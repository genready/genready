/**
 * The worker logged "Browser Render: 0ms" on every scan: it wrote a fixed 0
 * and never timed the render. The render now reports two times: how long it
 * waited for a page slot, and how long the render itself took. The wait is
 * the number that shows whether the scans need more page slots.
 */
import { existsSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { chromium } from 'playwright-chromium';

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

describe.skipIf(!hasChromium)('render timing', () => {
  let server: http.Server;
  let port = 0;

  beforeAll(async () => {
    vi.stubEnv('PLAYWRIGHT_ENABLED', 'true');
    vi.stubEnv('PLAYWRIGHT_MAX_PAGES', '1');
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

  it('reports the render time, and the slot wait when another render holds the slot', async () => {
    const { renderWithBrowser } = await import('../services/browserRenderer');
    const url = `http://127.0.0.1:${port}/`;
    const [first, second] = await Promise.all([renderWithBrowser(url), renderWithBrowser(url)]);

    expect(first.error).toBeUndefined();
    expect(second.error).toBeUndefined();
    expect(first.renderMs).toBeGreaterThanOrEqual(PAGE_DELAY_MS);
    expect(second.renderMs).toBeGreaterThanOrEqual(PAGE_DELAY_MS);
    expect(first.waitMs).toBeLessThan(PAGE_DELAY_MS / 2);
    // The second render waited for the first one to give the slot back.
    expect(second.waitMs).toBeGreaterThanOrEqual(PAGE_DELAY_MS);
  }, 60_000);
});
