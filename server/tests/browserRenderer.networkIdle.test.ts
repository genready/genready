/**
 * A page that never goes quiet on the network (chat widget, live analytics,
 * polling) must still render. The renderer used to wait for `networkidle`
 * with the full load timeout and threw the loaded page away when it expired,
 * so JavaScript-built sites with such widgets got no JS gap at all.
 *
 * The load wait and the quiet-network wait are separate: the page gets the
 * full timeout to load, then a short, capped wait for quiet.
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
const LOAD_TIMEOUT_MS = 8_000;

describe.skipIf(!hasChromium)('renderWithBrowser on a page that never goes quiet', () => {
  let server: http.Server;
  let port = 0;

  beforeAll(async () => {
    vi.stubEnv('PLAYWRIGHT_ENABLED', 'true');
    vi.stubEnv('PLAYWRIGHT_TIMEOUT_MS', String(LOAD_TIMEOUT_MS));
    vi.stubEnv('PLAYWRIGHT_NETWORK_IDLE_WAIT_MS', '1000');
    server = http.createServer((req, res) => {
      if (req.url === '/poll') {
        res.setHeader('content-type', 'application/json');
        return res.end('{}');
      }
      if (req.url === '/busy') {
        // Builds its text in the browser, then polls forever like a chat widget.
        res.setHeader('content-type', 'text/html');
        return res.end(
          '<html><body><div id="root"></div><script>' +
            'document.getElementById("root").innerHTML = "<h1>BUSY APP CONTENT</h1>";' +
            'setInterval(() => fetch("/poll"), 100);' +
            '</script></body></html>',
        );
      }
      res.statusCode = 404;
      res.end();
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    const { getBrowser } = await import('../services/browserRenderer');
    try {
      await (await getBrowser()).close();
    } catch {
      // browser never started
    }
    server?.close();
  });

  it('keeps the rendered page instead of failing with a timeout', async () => {
    const { renderWithBrowser } = await import('../services/browserRenderer');
    const r = await renderWithBrowser(`http://127.0.0.1:${port}/busy`);
    expect(r.error).toBeUndefined();
    expect(r.visibleText).toContain('BUSY APP CONTENT');
    expect(r.html).toContain('BUSY APP CONTENT');
  }, 60_000);

  it('does not spend the whole load timeout waiting for quiet', async () => {
    const { renderWithBrowser } = await import('../services/browserRenderer');
    const started = Date.now();
    await renderWithBrowser(`http://127.0.0.1:${port}/busy`);
    expect(Date.now() - started).toBeLessThan(LOAD_TIMEOUT_MS);
  }, 60_000);
});
