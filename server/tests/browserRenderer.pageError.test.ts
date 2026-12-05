/**
 * Security audit run-3: an error caused by the page itself (here a script
 * that removes document.body) made renderWithBrowser treat it as a browser
 * crash and kill the one shared Chromium. Other users' renders and PDF
 * exports on that browser failed with it. A page error must close only that
 * render's context.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { hasChromium } from './helpers/chromium';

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

const HOSTILE =
  "<!doctype html><html><head><title>x</title><script>addEventListener('load', () => { document.body.remove(); });</script></head><body><p>hello</p></body></html>";

describe.skipIf(!hasChromium)('renderWithBrowser page errors', () => {
  let server: http.Server;
  let port = 0;

  beforeAll(async () => {
    vi.stubEnv('PLAYWRIGHT_ENABLED', 'true');
    server = http.createServer((_req, res) => {
      res.setHeader('content-type', 'text/html');
      res.end(HOSTILE);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    const { closeBrowser } = await import('../services/browserRenderer');
    await closeBrowser();
    await new Promise<void>((r) => server.close(() => r()));
  });

  it('keeps the shared browser when a page removes its own body', async () => {
    const { getBrowser, renderWithBrowser } = await import('../services/browserRenderer');
    const browser = await getBrowser();

    const result = await renderWithBrowser(`http://127.0.0.1:${port}/`);

    expect(result.timedOut).toBe(false);
    expect(browser.isConnected()).toBe(true);
    expect(await getBrowser()).toBe(browser);
  }, 60_000);
});
