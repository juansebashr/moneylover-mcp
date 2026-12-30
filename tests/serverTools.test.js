import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

const originalToken = process.env.MONEYLOVER_TOKEN;
const originalDisable = process.env.MONEYLOVER_MCP_DISABLE_ENV_FILE;

describe('transfer_money MCP tool registration and schema', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    process.env.MONEYLOVER_MCP_DISABLE_ENV_FILE = '1';
    process.env.MONEYLOVER_TOKEN = 'test-token';
  });

  afterEach(() => {
    if (typeof originalToken === 'undefined') delete process.env.MONEYLOVER_TOKEN;
    else process.env.MONEYLOVER_TOKEN = originalToken;
    if (typeof originalDisable === 'undefined') delete process.env.MONEYLOVER_MCP_DISABLE_ENV_FILE;
    else process.env.MONEYLOVER_MCP_DISABLE_ENV_FILE = originalDisable;
  });

  async function setupToolClient(transferImpl) {
    const transferMoney = vi.fn(transferImpl);
    vi.doMock('../src/moneyloverClient.js', () => ({
      MoneyloverClient: class {
        constructor() {}
        transferMoney = transferMoney;
      },
      MoneyloverApiError: class extends Error {}
    }));
    vi.doMock('../src/tokenCache.js', () => ({
      readToken: vi.fn(),
      writeToken: vi.fn(),
      removeToken: vi.fn()
    }));

    const { createMoneyloverServer } = await import('../src/server.js');
    const server = createMoneyloverServer();
    const client = new Client({ name: 'test-client', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    return { client, server, transferMoney };
  }

  it('registers transfer_money and rejects invalid string/non-positive amounts at Zod schema level', async () => {
    const { client, server, transferMoney } = await setupToolClient(async () => ({ ids: ['tx1', 'tx2'] }));
    try {
      const { tools } = await client.listTools();
      expect(tools.some(t => t.name === 'transfer_money')).toBe(true);

      for (const bad of ['0', '0.00', '-5', '1e5', '1,000', 'abc', '   ']) {
        const res = await client.callTool({
          name: 'transfer_money',
          arguments: { fromWalletId: 'w1', toWalletId: 'w2', amount: bad, date: '2026-12-30' }
        });
        expect(res.isError).toBe(true);
        expect(res.content?.[0]?.text || '').toMatch(/Input validation error|positive/i);
      }
      expect(transferMoney).not.toHaveBeenCalled();
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('wraps array and primitive responses into valid MCP structuredContent objects', async () => {
    const { client, server } = await setupToolClient(async payload => {
      if (payload.note === 'array') return ['tx1', 'tx2'];
      if (payload.note === 'primitive') return true;
      return { ids: ['tx1', 'tx2'] };
    });

    try {
      const resArray = await client.callTool({
        name: 'transfer_money',
        arguments: { fromWalletId: 'w1', toWalletId: 'w2', amount: 1000, date: '2026-12-30', note: 'array' }
      });
      expect(resArray.isError).toBeFalsy();
      expect(resArray.structuredContent).toEqual({ transactions: ['tx1', 'tx2'] });

      const resPrim = await client.callTool({
        name: 'transfer_money',
        arguments: { fromWalletId: 'w1', toWalletId: 'w2', amount: '1000.5', date: '2026-12-30', note: 'primitive' }
      });
      expect(resPrim.isError).toBeFalsy();
      expect(resPrim.structuredContent).toEqual({ result: true });

      const resObj = await client.callTool({
        name: 'transfer_money',
        arguments: { fromWalletId: 'w1', toWalletId: 'w2', amount: 1000, date: '2026-12-30' }
      });
      expect(resObj.isError).toBeFalsy();
      expect(resObj.structuredContent).toEqual({ ids: ['tx1', 'tx2'] });
    } finally {
      await client.close();
      await server.close();
    }
  });
});
