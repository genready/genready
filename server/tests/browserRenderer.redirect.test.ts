/**
 * Security audit run-1 regression: the context.route() SSRF guard in
 * renderWithBrowser must see every redirect hop, not only the first request.
 * Chromium follows 3xx redirects internally without calling the route handler
 * again, so a public page that redirects to an internal host used to get its
 * body rendered and stored as report text.
 *
 * Loopback stands in for both sides: 127.0.0.1 is the "public" site (the
 * ipSafety mock says it is safe), while `localhost` and 127.0.0.2 go through
 * the real resolveSafeIps and must be blocked.
 */
import { existsSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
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
const MARKER = 'INTERNAL MARKER 7731';

describe.skipIf(!hasChromium)('renderWithBrowser redirect guard', () => {
  const internalHits: string[] = [];
  const pubHits: string[] = [];
  const HUGE_TOTAL = 200 * 1024 * 1024;
  let hugeSent = 0;
  let internal: http.Server;
  let pub: http.Server;
  let internalPort = 0;
  let pubPort = 0;

  beforeAll(async () => {
    vi.stubEnv('PLAYWRIGHT_ENABLED', 'true');
    internal = http.createServer((req, res) => {
      internalHits.push(`${req.headers.host}${req.url}`);
      res.setHeader('content-type', 'text/html');
      res.end(`<html><body><p>${MARKER}</p></body></html>`);
    });
    await new Promise<void>((r) => internal.listen(0, '0.0.0.0', () => r()));
    internalPort = (internal.address() as AddressInfo).port;

    pub = http.createServer((req, res) => {
      pubHits.push(req.url ?? '');
      const redirect = (status: number, location: string) => {
        res.statusCode = status;
        res.setHeader('location', location);
        res.end();
      };
      if (req.url === '/to-localhost') return redirect(302, `http://localhost:${internalPort}/a`);
      if (req.url === '/to-private') return redirect(301, `http://127.0.0.2:${internalPort}/b`);
      if (req.url === '/hop1') return redirect(302, '/hop2');
      if (req.url === '/hop2') return redirect(307, `http://127.0.0.2:${internalPort}/c`);
      if (req.url === '/to-public') return redirect(302, '/page');
      if (req.url === '/img-redirect') return redirect(302, `http://127.0.0.2:${internalPort}/img`);
      if (req.url === '/s1') return redirect(302, '/s2');
      if (req.url === '/s2') return redirect(302, `http://127.0.0.2:${internalPort}/script`);
      if (req.url === '/with-chained-script') {
        res.setHeader('content-type', 'text/html');
        return res.end(
          '<html><body><p>public page with script</p><script src="/s1"></script></body></html>',
        );
      }
      if (req.url === '/script-redirect') return redirect(302, '/app.js');
      if (req.url === '/app.js') {
        res.setHeader('content-type', 'text/javascript');
        return res.end("document.body.insertAdjacentHTML('beforeend', '<p>SCRIPT RAN</p>');");
      }
      if (req.url === '/with-safe-script') {
        res.setHeader('content-type', 'text/html');
        return res.end(
          '<html><body><p>public page</p><script src="/script-redirect"></script></body></html>',
        );
      }
      if (req.url === '/huge.png') {
        // Far more than any page asset; must be cut off, not buffered whole.
        res.setHeader('content-type', 'image/png');
        const chunk = Buffer.alloc(256 * 1024, 0x61);
        const write = () => {
          while (hugeSent < HUGE_TOTAL) {
            hugeSent += chunk.byteLength;
            if (!res.write(chunk)) return void res.once('drain', write);
          }
          res.end();
        };
        res.on('error', () => {});
        return write();
      }
      if (req.url === '/with-huge') {
        res.setHeader('content-type', 'text/html');
        return res.end(
          '<html><body><p>page with a huge image</p><img src="/huge.png"></body></html>',
        );
      }
      if (req.url === '/cookie-check') {
        if ((req.headers.cookie ?? '').includes('gate=1')) {
          res.setHeader('content-type', 'text/html');
          return res.end('<html><body><p>COOKIE OK</p></body></html>');
        }
        return redirect(302, '/cookie-set');
      }
      if (req.url === '/cookie-set') {
        res.setHeader('set-cookie', 'gate=1; Path=/');
        return redirect(302, '/cookie-check');
      }
      if (req.url === '/set-and-show') {
        res.setHeader('content-type', 'text/html');
        res.setHeader('set-cookie', ['seen=1; Path=/', 'other=2; Path=/']);
        return res.end(
          '<html><body><script>document.body.insertAdjacentHTML("beforeend", ' +
            'document.cookie.includes("seen=1") && document.cookie.includes("other=2") ' +
            '? "<p>BROWSER COOKIE OK</p>" : "<p>NO COOKIE</p>");</script></body></html>',
        );
      }
      if (req.url === '/gz') {
        res.setHeader('content-type', 'text/html');
        res.setHeader('content-encoding', 'gzip');
        return res.end(gzipSync('<html><body><p>GZIP PAGE</p></body></html>'));
      }
      if (req.url === '/bad-location') return redirect(302, 'http://[::1');
      if (req.url === '/with-media') {
        res.setHeader('content-type', 'text/html');
        return res.end(
          '<html><body><p>page with media</p>' +
            '<video src="/movie.mp4" autoplay muted preload="auto"></video>' +
            '<audio src="/song.mp3" preload="auto"></audio></body></html>',
        );
      }
      if (req.url === '/js-nav') {
        res.setHeader('content-type', 'text/html');
        return res.end(
          '<html><body><p>moving</p><script>location.href = "/hop1";</script></body></html>',
        );
      }
      if (req.url === '/with-iframes') {
        res.setHeader('content-type', 'text/html');
        return res.end(
          '<html><body><p>public page with frames</p>' +
            '<iframe src="/to-private"></iframe><iframe src="/hop1"></iframe><iframe src="/to-public"></iframe>' +
            '</body></html>',
        );
      }
      if (req.url === '/with-img') {
        res.setHeader('content-type', 'text/html');
        return res.end(
          '<html><body><p>public page with image</p><img src="/img-redirect"></body></html>',
        );
      }
      if (req.url === '/page') {
        res.setHeader('content-type', 'text/html');
        return res.end(
          '<html><body><h1>Public landing page</h1><p>Rendered by JavaScript fine.</p></body></html>',
        );
      }
      res.statusCode = 404;
      res.end();
    });
    await new Promise<void>((r) => pub.listen(0, '127.0.0.1', () => r()));
    pubPort = (pub.address() as AddressInfo).port;
  });

  afterAll(async () => {
    const { getBrowser } = await import('../services/browserRenderer');
    try {
      await (await getBrowser()).close();
    } catch {
      // browser never started
    }
    internal?.close();
    pub?.close();
  });

  beforeEach(() => {
    internalHits.length = 0;
    pubHits.length = 0;
  });

  const render = async (path: string) => {
    const { renderWithBrowser } = await import('../services/browserRenderer');
    return renderWithBrowser(`http://127.0.0.1:${pubPort}${path}`);
  };

  it('blocks a 302 redirect to localhost', async () => {
    const r = await render('/to-localhost');
    expect(internalHits).toEqual([]);
    expect(r.visibleText).not.toContain(MARKER);
    expect(r.html).not.toContain(MARKER);
  }, 60_000);

  it('blocks a 301 redirect to a private IP', async () => {
    const r = await render('/to-private');
    expect(internalHits).toEqual([]);
    expect(r.visibleText).not.toContain(MARKER);
  }, 60_000);

  it('blocks an internal host reached after a safe first hop', async () => {
    const r = await render('/hop1');
    expect(internalHits).toEqual([]);
    expect(r.visibleText).not.toContain(MARKER);
  }, 60_000);

  it('blocks a sub-resource that redirects to a private IP', async () => {
    const r = await render('/with-img');
    expect(internalHits).toEqual([]);
    expect(r.visibleText).toContain('public page with image');
  }, 60_000);

  it('blocks a sub-resource that reaches a private IP after a safe hop', async () => {
    const r = await render('/with-chained-script');
    expect(internalHits).toEqual([]);
    expect(r.visibleText).toContain('public page with script');
  }, 60_000);

  it('blocks frame navigations that redirect to a private IP', async () => {
    const r = await render('/with-iframes');
    expect(internalHits).toEqual([]);
    expect(r.visibleText).toContain('public page with frames');
  }, 60_000);

  it('blocks a script-started navigation that redirects to a private IP', async () => {
    const r = await render('/js-nav');
    expect(internalHits).toEqual([]);
    expect(r.visibleText).not.toContain(MARKER);
  }, 60_000);

  // The guard downloads each response in Node before Chromium gets it, so
  // video and audio (large, and not needed for page text) are never fetched.
  it('does not download video or audio', async () => {
    const r = await render('/with-media');
    expect(r.visibleText).toContain('page with media');
    expect(pubHits).not.toContain('/movie.mp4');
    expect(pubHits).not.toContain('/song.mp3');
  }, 60_000);

  it('fetches the start page only once after resolving its redirects', async () => {
    await render('/to-public');
    expect(pubHits.filter((u) => u === '/page')).toHaveLength(1);
  }, 60_000);

  it('fetches a start URL with a #fragment only once', async () => {
    const r = await render('/page#section');
    expect(r.visibleText).toContain('Public landing page');
    expect(pubHits.filter((u) => u === '/page')).toHaveLength(1);
  }, 60_000);

  it('cuts off a huge response instead of holding all of it in memory', async () => {
    hugeSent = 0;
    const r = await render('/with-huge');
    expect(r.visibleText).toContain('page with a huge image');
    expect(hugeSent).toBeLessThan(HUGE_TOTAL);
  }, 60_000);

  it('keeps a cookie set during a redirect chain', async () => {
    const r = await render('/cookie-check');
    expect(r.visibleText).toContain('COOKIE OK');
  }, 60_000);

  it('passes every Set-Cookie of a response on to the browser', async () => {
    const r = await render('/set-and-show');
    expect(r.visibleText).toContain('BROWSER COOKIE OK');
  }, 60_000);

  it('renders a gzip-encoded page', async () => {
    const r = await render('/gz');
    expect(r.visibleText).toContain('GZIP PAGE');
  }, 60_000);

  it('answers a malformed Location header with an error, and the next render still works', async () => {
    const bad = await render('/bad-location');
    expect(bad.visibleText).toBe('');
    expect(bad.error).toBeDefined();
    const next = await render('/page');
    expect(next.visibleText).toContain('Public landing page');
  }, 60_000);

  it('still follows a redirect between public pages and renders the target', async () => {
    const r = await render('/to-public');
    expect(r.error).toBeUndefined();
    expect(r.status).toBe(200);
    expect(r.visibleText).toContain('Public landing page');
  }, 60_000);

  it('keeps the final URL as the page URL, so relative assets still load', async () => {
    const r = await render('/to-public');
    // Relative links resolve against the final page, not the redirecting one.
    expect(r.html).toContain('Public landing page');
    const { renderWithBrowser } = await import('../services/browserRenderer');
    const viaRedirect = await renderWithBrowser(`http://127.0.0.1:${pubPort}/with-safe-script`);
    expect(viaRedirect.visibleText).toContain('SCRIPT RAN');
  }, 60_000);
});
