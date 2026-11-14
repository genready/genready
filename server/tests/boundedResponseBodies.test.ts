/**
 * Security audit run-2 (high + medium): fetchWithTimeout clears its timer when
 * the headers arrive, so `response.text()` on a third-party body has no size
 * cap and no deadline, and undici expands gzip ~1000x. Every scanner read of a
 * body the requester controls must go through readBoundedBody.
 *
 * Loopback fixture only. resolveSafeIps is mocked to accept 127.0.0.1.
 */
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import zlib from 'node:zlib';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

vi.mock('../db', () => ({ db: {}, pool: {} }));

vi.mock('../utils/ipSafety', async (orig) => {
  const real = await orig<typeof import('../utils/ipSafety')>();
  return {
    ...real,
    resolveSafeIps: async () => ({ safe: true, ips: [{ address: '127.0.0.1', family: 4 }] }),
  };
});

// The https URLs that checkMeta and fetchClientMetadata build are sent to the
// same loopback fixture over http; nothing else about the fetch changes.
const fx = vi.hoisted(() => ({ port: 0 }));
vi.mock('../utils/fetchWithTimeout', async (orig) => {
  const real = await orig<typeof import('../utils/fetchWithTimeout')>();
  const local = (url: string) => url.replace(/^https:\/\/[^/]+/, `http://127.0.0.1:${fx.port}`);
  return {
    ...real,
    fetchWithTimeout: (url: string, ...rest: any[]) =>
      (real.fetchWithTimeout as any)(local(url), ...rest),
  };
});

const MB = 1024 * 1024;
const BOMB = zlib.gzipSync(Buffer.alloc(32 * MB, 'a'), { level: 9 }); // ~32 KB on the wire
let server: http.Server;
let base = '';
const state = { dripClosedEarly: false, dripFinished: false };

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const url = req.url ?? '/';
    if (url === '/llms.txt' || url.startsWith('/?genready-verify')) {
      res.writeHead(200, {
        'content-type': url === '/llms.txt' ? 'text/plain' : 'text/html',
        'content-encoding': 'gzip',
      });
      return res.end(BOMB);
    }
    if (url === '/client.json') {
      // gzip body that decompresses to 16 MiB, sent over 7 s (past the 5 s budget)
      const gz = zlib.gzipSync(Buffer.alloc(16 * MB, 0x20));
      res.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'gzip' });
      const parts = 14;
      const step = Math.ceil(gz.length / parts);
      let i = 0;
      req.socket.on('close', () => {
        if (!state.dripFinished) state.dripClosedEarly = true;
      });
      const tick = () => {
        if (res.destroyed) return;
        if (i >= parts) {
          state.dripFinished = true;
          return res.end();
        }
        res.write(gz.subarray(i * step, (i + 1) * step));
        i++;
        setTimeout(tick, 500);
      };
      return tick();
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<html><body>ok</body></html>');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  fx.port = (server.address() as AddressInfo).port;
  base = `http://127.0.0.1:${fx.port}`;
});

afterAll(async () => {
  server.closeAllConnections?.();
  await new Promise<void>((r) => server.close(() => r()));
});

describe('scanner response bodies are bounded', () => {
  it('llms.txt is read and cached at most 1 MiB, not the full gzip-expanded body', async () => {
    const { analyzeCrawlability } = await import('../services/crawlabilityAnalysis');
    const { hostCache } = await import('../utils/hostCache');
    hostCache.clear();
    await analyzeCrawlability(`${base}/`, '<html><body>ok</body></html>');
    const entry = hostCache.get('127.0.0.1', 'llms.txt');
    expect(entry?.content?.length ?? 0).toBeLessThanOrEqual(1 * MB);
  }, 30_000);

  it('domain meta verification reads a bounded prefix of the homepage', async () => {
    const { checkMeta } = await import('../services/domainService');
    const before = process.memoryUsage().arrayBuffers;
    const started = Date.now();
    const result = await checkMeta('evil.test', 'tok-123');
    expect(result.ok).toBe(false);
    expect(Date.now() - started).toBeLessThan(9_000);
    // The full 32 MiB body would show up as tens of MB of new buffers.
    expect(process.memoryUsage().arrayBuffers - before).toBeLessThan(16 * MB);
  }, 30_000);

  it('OAuth client metadata stops at 64 KiB and at the 5 s budget (no login needed)', async () => {
    const { fetchClientMetadata } = await import('../services/oauth/clientMetadata');
    state.dripClosedEarly = false;
    state.dripFinished = false;
    const started = Date.now();
    const result = await fetchClientMetadata('https://attacker.example/client.json');
    const elapsed = Date.now() - started;
    expect(result.ok).toBe(false);
    expect(elapsed).toBeLessThan(6_000);
    await new Promise((r) => setTimeout(r, 200));
    expect(state.dripFinished).toBe(false);
  }, 30_000);
});

describe('no unbounded body reads on third-party responses', () => {
  // Every one of these read a body that a scanned site or a caller-chosen URL
  // controls. They must use readBoundedBody/readBoundedBytes, never .text()/.json().
  const files = [
    'server/workers/analysisWorker.ts',
    'server/services/analysisService.ts',
    'server/services/crawlabilityAnalysis.ts',
    'server/services/domainService.ts',
    'server/services/agentReadinessAnalysis.ts',
    'server/services/wafDetector.ts',
    'server/services/siteChecks/llmsTxtCoverage.ts',
    'server/services/oauth/clientMetadata.ts',
    'server/services/webhookService.ts',
  ];
  // Reads of a trusted operator-configured provider, not of a scanned site:
  // analysisWorker reads the site-shot.com API error text and JSON reply.
  const allowed: Record<string, number> = { 'server/workers/analysisWorker.ts': 2 };
  it.each(files)('%s has no unbounded response.text() / resp.text()', (file) => {
    const src = readFileSync(path.join(__dirname, '..', '..', file), 'utf8');
    const reads = src.match(/\b(response|resp|res|viaGet)\.(text|json)\(\)/g) ?? [];
    expect(reads.length).toBe(allowed[file] ?? 0);
  });
});
