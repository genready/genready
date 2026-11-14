/**
 * Security audit run-2 (medium): the per-render byte budget (MAX_RENDER_BYTES)
 * was checked before each body read and charged only after it, so parallel
 * requests from page JavaScript each saw the full room. The budget must hold
 * however many requests run at once, and in-flight fetches are limited.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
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

const MB = 1024 * 1024;
const GZ = gzipSync(Buffer.alloc(13 * MB, 0)); // ~13 KB on the wire, 13 MB decoded
let server: http.Server;
let port = 0;
let inFlight = 0;
let maxInFlight = 0;

beforeAll(async () => {
  server = http.createServer((_req, res) => {
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    res.on('close', () => inFlight--);
    res.setHeader('content-type', 'application/octet-stream');
    res.setHeader('content-encoding', 'gzip');
    // A short delay so concurrent requests really overlap.
    setTimeout(() => res.end(GZ), 50);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  port = (server.address() as AddressInfo).port;
});

afterAll(() => {
  server.closeAllConnections?.();
  server.close();
});

const fakeRoute = (url: string, out: { fulfilled: number; aborted: number; bytes: number }) => ({
  request: () => ({
    url: () => url,
    method: () => 'GET',
    resourceType: () => 'fetch',
    isNavigationRequest: () => false,
    allHeaders: async () => ({}),
    postDataBuffer: () => null,
  }),
  fulfill: async (f: { body: Buffer }) => {
    out.fulfilled++;
    out.bytes += f.body.byteLength;
  },
  abort: async () => {
    out.aborted++;
  },
});

describe('browser fetch guard render budget', () => {
  it('holds MAX_RENDER_BYTES when the page fetches many large bodies in parallel', async () => {
    const { createBrowserFetchGuard, MAX_RENDER_BYTES } =
      await import('../services/browserFetchGuard');
    const guard = createBrowserFetchGuard({
      renderUrl: 'http://site.test/',
      timeoutMs: 20_000,
      userAgent: 'test',
    });
    const out = { fulfilled: 0, aborted: 0, bytes: 0 };
    maxInFlight = 0;
    await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        guard.handleRoute(fakeRoute(`http://site.test:${port}/c${i}`, out) as any),
      ),
    );
    expect(out.bytes).toBeLessThanOrEqual(MAX_RENDER_BYTES);
    expect(out.fulfilled + out.aborted).toBe(10);
    expect(maxInFlight).toBeLessThanOrEqual(6);
  }, 60_000);
});
