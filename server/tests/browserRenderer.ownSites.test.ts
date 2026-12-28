/**
 * A render with the name of a browser opens only pages of sites that the user
 * added. A redirect, a script or a meta refresh must not take the page to
 * another site: that site would get a request with the browser name.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { hasChromium } from './helpers/chromium';

vi.mock('../utils/ipSafety', () => ({
  resolveSafeIps: async () => ({ safe: true, ips: [{ address: '127.0.0.1', family: 4 }] }),
}));

describe.skipIf(!hasChromium)('renderWithBrowser with a check of the address', () => {
  let server: http.Server;
  let port = 0;
  const hits: string[] = [];
  const asked: string[] = [];
  const other = (path: string) => `http://other.test:${port}${path}`;

  beforeAll(async () => {
    vi.stubEnv('PLAYWRIGHT_ENABLED', 'true');
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const pages: Record<string, () => string> = {
      '/script': () => `<script>location.href = "${other('/x')}"</script>`,
      '/late-script': () =>
        `<script>setTimeout(() => (location.href = "${other('/x')}"), 300)</script>`,
      '/meta': () => `<meta http-equiv="refresh" content="0;url=${other('/x')}">`,
      '/frame-moves-page': () =>
        `<iframe srcdoc="<script>top.location.href='${other('/x')}'</script>"></iframe>`,
      '/popup': () => `<script>window.open("${other('/popup')}")</script>`,
      '/frame': () => `<iframe src="${other('/frame-file')}"></iframe>`,
      '/script-own': () => '<script>location.href = "/end"</script>',
      '/end': () => '<p>The end</p>',
    };
    const redirects: Record<string, () => string> = {
      '/redirect': () => other('/x'),
      '/redirect-own': () => `http://www.own.test:${port}/end`,
      '/redirect-twice': () => '/redirect',
      '/script-then-redirect-target': () => other('/x'),
    };
    pages['/script-then-redirect'] = () =>
      '<script>location.href = "/script-then-redirect-target"</script>';
    server = http.createServer((req, res) => {
      const path = req.url ?? '';
      hits.push(`${req.headers.host?.split(':')[0]}${path}`);
      if (redirects[path]) return res.writeHead(302, { location: redirects[path]() }).end();
      res.setHeader('content-type', 'text/html');
      res.end(`<html><body><p>A page</p>${pages[path]?.() ?? ''}</body></html>`);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    const { closeBrowser } = await import('../services/browserRenderer');
    await closeBrowser();
    server?.close();
  });

  beforeEach(() => {
    hits.length = 0;
    asked.length = 0;
  });

  const render = async (path: string, isChecked = true) => {
    const { renderWithBrowser } = await import('../services/browserRenderer');
    const allowNavigation = async (url: string) => {
      asked.push(url);
      return /(^|\.)own\.test$/.test(new URL(url).hostname);
    };
    return renderWithBrowser(`http://own.test:${port}${path}`, {
      userAgent: 'Desktop',
      ...(isChecked ? { allowNavigation } : {}),
    });
  };
  const otherHits = () => hits.filter((hit) => hit.startsWith('other.test'));

  it.each([
    ['a redirect', '/redirect'],
    ['a second redirect', '/redirect-twice'],
    ['a script', '/script'],
    ['a script that waits', '/late-script'],
    ['a script and then a redirect', '/script-then-redirect'],
    ['a meta refresh', '/meta'],
    ['a frame that moves the page', '/frame-moves-page'],
  ])(
    'sends nothing to another site after %s',
    async (_, path) => {
      await render(path);
      expect(asked).toContain(other('/x'));
      expect(otherHits()).toEqual([]);
    },
    60_000,
  );

  it('opens no second window, and still reads the page', async () => {
    const result = await render('/popup');
    expect(result.visibleText).toContain('A page');
    expect(otherHits()).toEqual([]);
    expect(asked).not.toContain(other('/popup'));
  }, 60_000);

  it.each(['/redirect-own', '/script-own'])(
    'follows the page to the same site: %s',
    async (path) => {
      expect((await render(path)).visibleText).toContain('The end');
    },
    60_000,
  );

  it('keeps the frames of a page', async () => {
    expect((await render('/frame')).visibleText).toContain('A page');
    expect(otherHits()).toEqual(['other.test/frame-file']);
    expect(asked).not.toContain(other('/frame-file'));
  }, 60_000);

  it('stops when the check fails', async () => {
    const { renderWithBrowser } = await import('../services/browserRenderer');
    const result = await renderWithBrowser(`http://own.test:${port}/end`, {
      allowNavigation: () => Promise.reject(new Error('no answer')),
    });
    expect(result.error).toBeTruthy();
    expect(hits).toEqual([]);
  }, 60_000);

  it('goes to another site without the check, as before', async () => {
    await render('/script', false);
    expect(otherHits()).toEqual(['other.test/x']);
  }, 60_000);
});
