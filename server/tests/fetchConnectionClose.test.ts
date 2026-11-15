/**
 * The pinned per-hop dispatcher was built with `pipelining: 0`, which makes
 * undici send `Connection: close` on every request. The end of a body is then
 * the end of the socket, and undici 7 asserts when the socket ends while its
 * parser is paused: any time the reader is a moment behind the last chunk.
 * That assertion is thrown inside a socket event, so nothing can catch it. It
 * reached the process as an uncaught exception 4 times on 2026-11-14 and 4
 * times on 2026-11-15 (logs/error.log).
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';

vi.mock('../utils/ipSafety', async (orig) => {
  const real = await orig<typeof import('../utils/ipSafety')>();
  return {
    ...real,
    resolveSafeIps: async (host: string) =>
      host === 'site.test'
        ? { safe: true, ips: [{ address: '127.0.0.1', family: 4 }] }
        : real.resolveSafeIps(host),
  };
});

let server: http.Server;
let port = 0;
const seenConnectionHeaders: Array<string | undefined> = [];

beforeAll(async () => {
  server = http.createServer((req, res) => {
    seenConnectionHeaders.push(req.headers.connection);
    const size = Number(new URL(req.url ?? '/', 'http://x').searchParams.get('size') ?? 1000);
    res.writeHead(200, { 'content-type': 'text/html', 'content-length': String(size) });
    res.end(Buffer.alloc(size, 0x61));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  port = (server.address() as AddressInfo).port;
});

afterAll(() => {
  server.closeAllConnections?.();
  server.close();
});

describe('the pinned fetch and the end of a response', () => {
  it('does not ask the server to close the connection after the response', async () => {
    const { fetchWithTimeout } = await import('../utils/fetchWithTimeout');
    const response = await fetchWithTimeout(`http://site.test:${port}/?size=1000`, {}, 5000);
    await response.arrayBuffer();
    expect(seenConnectionHeaders.at(-1)).not.toBe('close');
  });

  it('sends the same on a single hop, the path the render guard uses', async () => {
    const { fetchSingleHop } = await import('../utils/fetchWithTimeout');
    const response = await fetchSingleHop(`http://site.test:${port}/?size=1000`, {}, 5000);
    await response.arrayBuffer();
    expect(seenConnectionHeaders.at(-1)).not.toBe('close');
  });

  it.each([20_000, 70_000, 300_000, 2_000_000])(
    'reads a %i byte body in full when the reader starts late, with no uncaught exception',
    async (size) => {
      const { fetchWithTimeout } = await import('../utils/fetchWithTimeout');
      const uncaught: unknown[] = [];
      const record = (error: unknown) => uncaught.push(error);
      process.on('uncaughtException', record);
      try {
        const response = await fetchWithTimeout(`http://site.test:${port}/?size=${size}`, {}, 5000);
        await new Promise((r) => setTimeout(r, 300));
        const body = await response.arrayBuffer();
        await new Promise((r) => setTimeout(r, 100));
        expect(body.byteLength).toBe(size);
        expect(uncaught).toEqual([]);
      } finally {
        process.off('uncaughtException', record);
      }
    },
  );
});
