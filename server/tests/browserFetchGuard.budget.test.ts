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
const SMALL_SCRIPT = Buffer.alloc(40 * 1024, 0x61); // a 40 KB chunk
let server: http.Server;
let port = 0;
let inFlight = 0;
let maxInFlight = 0;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (req.url?.startsWith('/chunk')) {
      // A page's own script: a small body that takes a moment to arrive, so
      // six of them are being read at the same time.
      res.writeHead(200, { 'content-type': 'application/javascript' });
      res.flushHeaders();
      setTimeout(() => res.end(SMALL_SCRIPT), 150);
      return;
    }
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

  it('serves every script when a page loads six small ones at the same time', async () => {
    // vibecodeapp.com, 2026-11-15: a Next.js page loads its chunks in parallel.
    // Each read reserved the full per-resource cap, so the fifth and sixth
    // found no room left, failed, and the page fell to its error screen.
    const { createBrowserFetchGuard } = await import('../services/browserFetchGuard');
    const guard = createBrowserFetchGuard({
      renderUrl: 'http://site.test/',
      timeoutMs: 20_000,
      userAgent: 'test',
    });
    const out = { fulfilled: 0, aborted: 0, bytes: 0 };
    await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        guard.handleRoute(fakeRoute(`http://site.test:${port}/chunk${i}.js`, out) as any),
      ),
    );
    expect(out.aborted).toBe(0);
    expect(out.fulfilled).toBe(6);
    expect(out.bytes).toBe(6 * SMALL_SCRIPT.byteLength);
  }, 30_000);

  it('still serves one large script, up to the per-resource cap', async () => {
    const { createBrowserFetchGuard } = await import('../services/browserFetchGuard');
    const guard = createBrowserFetchGuard({
      renderUrl: 'http://site.test/',
      timeoutMs: 20_000,
      userAgent: 'test',
    });
    const out = { fulfilled: 0, aborted: 0, bytes: 0 };
    await guard.handleRoute(fakeRoute(`http://site.test:${port}/large`, out) as any);
    expect(out.fulfilled).toBe(1);
    expect(out.bytes).toBe(13 * MB);
  }, 30_000);
});
