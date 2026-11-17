/**
 * Production runs 3 scans at once (MAX_CONCURRENT_JOBS) but had 2 page slots,
 * and a render gave up after 15 s in the queue. In 7 days, 17 of 138 renders
 * had to wait. With 9 pages and 3 parallel renders, one waited 15.7 s, so it
 * would have failed. Each job now has its own slot, and a render that still
 * has to wait (site scans use the same slots) waits up to 30 s.
 */
import { existsSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { chromium } from 'playwright-chromium';
import { MAX_CONCURRENT_JOBS } from '../workers/analysis/config';

vi.mock('../utils/ipSafety', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../utils/ipSafety')>();
  return {
    ...actual,
    resolveSafeIps: async (host: string) => {
      if (host === '127.0.0.1') return { safe: true, ips: [{ address: '127.0.0.1', family: 4 }] };
      return actual.resolveSafeIps(host);
    },
  };
});

const hasChromium = existsSync(chromium.executablePath());
const PAGE_DELAY_MS = 1_000;

describe('default page slots', () => {
  beforeAll(() => {
    vi.stubEnv('PLAYWRIGHT_MAX_PAGES', undefined);
    vi.stubEnv('PLAYWRIGHT_ACQUIRE_TIMEOUT_MS', undefined);
  });

  it('has one page slot for each scan that can run at once', async () => {
    const { getBrowserRendererStatus } = await import('../services/browserRenderer');
    expect(getBrowserRendererStatus().maxPages).toBeGreaterThanOrEqual(MAX_CONCURRENT_JOBS);
  });

  it('lets a render wait 30 s for a slot before it gives up', async () => {
    const { getBrowserRendererStatus } = await import('../services/browserRenderer');
    expect(getBrowserRendererStatus().slotWaitLimitMs).toBe(30_000);
  });
});

describe.skipIf(!hasChromium)('renders of all running scans at once', () => {
  let server: http.Server;
  let port = 0;

  beforeAll(async () => {
    vi.stubEnv('PLAYWRIGHT_ENABLED', 'true');
    vi.stubEnv('PLAYWRIGHT_MAX_PAGES', undefined);
    vi.stubEnv('PLAYWRIGHT_NETWORK_IDLE_WAIT_MS', '500');
    server = http.createServer((_req, res) => {
      setTimeout(() => {
        res.setHeader('content-type', 'text/html');
        res.end('<html><body><h1>Slow page</h1></body></html>');
      }, PAGE_DELAY_MS);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    const { closeBrowser } = await import('../services/browserRenderer');
    await closeBrowser();
    server?.close();
  });

  it('does not make any of them wait for a slot', async () => {
    const { renderWithBrowser } = await import('../services/browserRenderer');
    const url = `http://127.0.0.1:${port}/`;
    const results = await Promise.all(
      Array.from({ length: MAX_CONCURRENT_JOBS }, () => renderWithBrowser(url)),
    );
    for (const r of results) {
      expect(r.error).toBeUndefined();
      expect(r.waitMs).toBeLessThan(PAGE_DELAY_MS / 2);
    }
  }, 60_000);
});
