/**
 * Security audit run-2 (medium): webhook test and delivery read the whole
 * receiver reply with response.text() after the 10 s timer was cleared, so a
 * receiver the user chose could send a huge, gzip-expanded or never-ending
 * body. The reply read must be capped and finish inside the delivery budget.
 */
import { describe, it, expect, vi, afterAll } from 'vitest';
import http from 'node:http';
import zlib from 'node:zlib';
import type { AddressInfo } from 'node:net';

const state = vi.hoisted(() => ({ url: '' }));
vi.mock('../db', () => {
  const row = () => ({
    id: 'wh1',
    userId: 'u1',
    apiKeyId: 'k1',
    url: state.url,
    secret: 'enc',
    events: ['report.completed'],
    active: true,
    failCount: 0,
  });
  const chain: any = {
    select: () => chain,
    from: () => chain,
    where: () => chain,
    limit: async () => [row()],
    insert: () => ({ values: () => Promise.resolve([]) }),
  };
  return { db: chain, pool: {} };
});
vi.mock('../lib/crypto', () => ({
  encryptSecret: (s: string) => s,
  decryptSecret: () => 'dummy-secret',
}));
// Stands in for a public receiver host that passes the real check.
vi.mock('../utils/urlSecurity', () => ({ validateURL: async () => ({ isValid: true }) }));
vi.mock('../utils/ipSafety', () => ({
  resolveSafeIps: async () => ({ safe: true, ips: [{ address: '127.0.0.1', family: 4 }] }),
}));

const { sendTestWebhook } = await import('../services/webhookService');

const servers: http.Server[] = [];
const listen = (handler: http.RequestListener) =>
  new Promise<string>((resolve) => {
    const s = http.createServer(handler);
    servers.push(s);
    s.listen(0, '127.0.0.1', () =>
      resolve(`http://127.0.0.1:${(s.address() as AddressInfo).port}/hook`),
    );
  });

afterAll(() => {
  for (const s of servers) {
    s.closeAllConnections?.();
    s.close();
  }
});

describe('webhook receiver reply is bounded', () => {
  it('stores at most 1000 chars of a gzip bomb and does not expand it in memory', async () => {
    const bomb = zlib.gzipSync(Buffer.alloc(32 * 1024 * 1024, 0x41), { level: 9 });
    state.url = await listen((req, res) => {
      req.resume();
      res.writeHead(200, { 'content-type': 'text/plain', 'content-encoding': 'gzip' });
      res.end(bomb);
    });
    const before = process.memoryUsage().arrayBuffers;
    const result = await sendTestWebhook('wh1', 'u1');
    expect(result.statusCode).toBe(200);
    expect(result.responseBody?.length ?? 0).toBeLessThanOrEqual(1000);
    expect(process.memoryUsage().arrayBuffers - before).toBeLessThan(16 * 1024 * 1024);
  }, 30_000);

  it('a receiver that drips its reply forever does not hold the call past the budget', async () => {
    state.url = await listen((req, res) => {
      req.resume();
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.write('a');
      const t = setInterval(() => res.write('a'), 500);
      res.on('close', () => clearInterval(t));
    });
    const started = Date.now();
    const result = await sendTestWebhook('wh1', 'u1');
    expect(result.statusCode).toBe(200);
    expect(Date.now() - started).toBeLessThan(12_000);
  }, 30_000);
});
