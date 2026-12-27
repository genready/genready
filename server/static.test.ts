import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import request from 'supertest';
import http from 'http';
import type { AddressInfo } from 'net';
import fs from 'fs';
import os from 'os';
import path from 'path';

import { useAssets } from './assets';
import { serveStatic, isNoIndexPath } from './static';

// C1 regression coverage.
//
// The SPA fallback handler is reached by three different kinds of request and
// only one of them may be told not to index:
//   1. authenticated app routes (`/dashboard`, `/settings`, ...) - noindex
//   2. public pages with no prerendered file (`/pricing`, `/docs/api`,
//      `/docs/mcp`) - indexed in production today, must stay indexable
//   3. an SSR route whose render threw and called next() - must not be
//      deindexed because of a transient failure
//
// A blanket `X-Robots-Tag: noindex, nofollow` on this handler deindexes (2)
// and (3) the moment the branch merges, with SSR_ROUTES still empty.

describe('isNoIndexPath', () => {
  it('flags every authenticated app route from the design doc', () => {
    for (const p of [
      '/auth',
      '/auth/login',
      '/auth/register',
      '/forgot-password',
      '/reset-password',
      '/report/abc-123',
      '/settings',
      '/settings/team',
      '/clients',
      '/client',
      '/client/sites/abc',
      '/invite/abc',
      '/admin',
      '/profile',
      '/profile/billing',
      '/domains',
      '/domains/42/analyze',
      '/api-keys',
      '/scheduled-scans',
      '/dashboard',
      '/dashboard/overview',
      '/print/client-report/0b7e0a5e-1c1f-4b7e-9a11-3f0c8f1d2a44',
    ]) {
      expect(isNoIndexPath(p), `${p} should be noindex`).toBe(true);
    }
  });

  it('never flags a public marketing or docs page', () => {
    for (const p of [
      '/',
      '/pricing',
      '/support',
      '/privacy',
      '/terms',
      '/refund',
      '/how-the-score-works',
      '/bot',
      '/docs/api',
      '/docs/mcp',
      '/blog',
      '/blog/llms-txt',
      '/help',
      '/help/getting-started',
    ]) {
      expect(isNoIndexPath(p), `${p} must stay indexable`).toBe(false);
    }
  });

  it('does not flag the public shareable report route', () => {
    // `/report/:jobId` is the owner's private view; `/r/:slug` is its public
    // counterpart. A naive substring match would catch both.
    expect(isNoIndexPath('/r/abc')).toBe(false);
    expect(isNoIndexPath('/report/abc')).toBe(true);
  });

  it('does not flag public paths that merely start with a noindex prefix', () => {
    expect(isNoIndexPath('/admin-guide')).toBe(false);
    expect(isNoIndexPath('/settings-explained')).toBe(false);
    expect(isNoIndexPath('/clientele')).toBe(false);
  });

  it('matches case-insensitively and ignores query and hash', () => {
    expect(isNoIndexPath('/Dashboard')).toBe(true);
    expect(isNoIndexPath('/dashboard?tab=scans')).toBe(true);
    expect(isNoIndexPath('/pricing?plan=pro#faq')).toBe(false);
  });
});

describe('serveStatic SPA fallback headers', () => {
  let root: string;
  let app: express.Express;

  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'genready-static-'));
    fs.mkdirSync(path.join(root, 'public'), { recursive: true });
    fs.writeFileSync(path.join(root, 'public', 'index.html'), '<!doctype html><div id="root">');
    fs.mkdirSync(path.join(root, 'prerendered', 'blog'), { recursive: true });
    fs.writeFileSync(path.join(root, 'prerendered', 'index.html'), '<!doctype html>home');
    fs.writeFileSync(path.join(root, 'prerendered', 'blog', 'known.html'), '<!doctype html>post');

    app = express();
    serveStatic(app, root);
  });

  afterAll(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('does not deindex /pricing', async () => {
    const res = await request(app).get('/pricing');
    expect(res.status).toBe(200);
    expect(res.headers['x-robots-tag']).toBeUndefined();
  });

  it('does not deindex the docs pages', async () => {
    for (const p of ['/docs/api', '/docs/mcp']) {
      const res = await request(app).get(p);
      expect(res.status).toBe(200);
      expect(res.headers['x-robots-tag'], `${p} must stay indexable`).toBeUndefined();
    }
  });

  it('does not deindex an SSR route that fell through to the shell', async () => {
    // `/privacy` has no prerendered file here, which is exactly the shape of
    // "SSR matched the route but renderToString threw and called next()".
    const res = await request(app).get('/privacy');
    expect(res.status).toBe(200);
    expect(res.headers['x-robots-tag']).toBeUndefined();
  });

  it('deindexes authenticated app routes', async () => {
    for (const p of [
      '/dashboard',
      '/settings',
      '/admin',
      '/profile/billing',
      '/api-keys',
      '/clients',
      '/client',
    ]) {
      const res = await request(app).get(p);
      expect(res.status).toBe(200);
      expect(res.headers['x-robots-tag'], `${p} should be noindex`).toContain('noindex');
    }
  });

  it('leaves prerendered pages untouched and cacheable', async () => {
    const res = await request(app).get('/blog/known');
    expect(res.status).toBe(200);
    expect(res.text).toContain('post');
    expect(res.headers['x-robots-tag']).toBeUndefined();
    expect(res.headers['cache-control']).toContain('public');
  });

  it('serves the SPA shell with no-cache for app routes', async () => {
    const res = await request(app).get('/dashboard');
    expect(res.headers['cache-control']).toContain('no-cache');
  });
});

// Soft-404 regression coverage. The fallback used to answer every unknown path
// with the SPA shell and HTTP 200, so crawlers could index junk URLs and a typo
// in an API path looked like success.
describe('serveStatic not-found status', () => {
  let root: string;
  let app: express.Express;

  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'genready-static-404-'));
    fs.mkdirSync(path.join(root, 'public'), { recursive: true });
    fs.writeFileSync(path.join(root, 'public', 'index.html'), '<!doctype html><div id="root">');
    fs.mkdirSync(path.join(root, 'prerendered', 'blog'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'prerendered', 'blog', 'unpublished.html'),
      '<!doctype html>stale',
    );

    app = express();
    // Stands in for the SSR middleware reporting a missing article.
    app.use((req, res, next) => {
      if (req.path === '/blog/unpublished' || req.path === '/blog/gone')
        res.locals.ssrNotFound = true;
      next();
    });
    serveStatic(app, root);
  });

  afterAll(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('answers an unknown page with 404 and the SPA shell, so the client can render its not-found view', async () => {
    for (const p of ['/this-does-not-exist', '/blog/a/b', '/pricing/extra', '/r/abc']) {
      const res = await request(app).get(p);
      expect(res.status, p).toBe(404);
      expect(res.text).toContain('<div id="root">');
      expect(res.headers['cache-control']).toContain('no-cache');
    }
  });

  it('answers an unknown API path with a JSON 404, not the app shell', async () => {
    for (const p of ['/api/nope', '/api', '/api/v1/nope']) {
      const res = await request(app).get(p);
      expect(res.status, p).toBe(404);
      expect(res.headers['content-type']).toContain('application/json');
      expect(res.body.error.code).toBe('NOT_FOUND');
    }
  });

  it('keeps 200 for every client route, whatever its spelling', async () => {
    for (const p of [
      '/',
      '/auth/login',
      '/report/0b7e0a5e-1c1f-4b7e-9a11-3f0c8f1d2a44',
      '/print/site-analysis/42',
      '/print/client-report/0b7e0a5e-1c1f-4b7e-9a11-3f0c8f1d2a44',
      '/profile/billing',
      '/blog/some-post',
      '/help/getting-started',
      '/domains/7/analyze',
      '/connected-apps',
      '/dashboard/domains/7',
      '/Pricing',
      '/pricing/',
      '/docs/mcp?client=cursor',
    ]) {
      const res = await request(app).get(p);
      expect(res.status, p).toBe(200);
    }
  });

  it('answers 404 for an article SSR could not find, even over a stale prerendered copy', async () => {
    for (const p of ['/blog/gone', '/blog/unpublished']) {
      const res = await request(app).get(p);
      expect(res.status, p).toBe(404);
      expect(res.text).not.toContain('stale');
    }
  });
});

// Report pages are client-rendered from the SPA shell. Their chunk used to be
// discovered only after the main bundle ran; the shell now hints it so both
// download at once (and entry-client.tsx fetches the data alongside).
describe('serveStatic report shell preload hints', () => {
  let root: string;
  let app: express.Express;

  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'genready-static-preload-'));
    fs.mkdirSync(path.join(root, 'public', '.vite'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'public', 'index.html'),
      '<!doctype html><html><head><title>x</title></head><body><div id="root"></div></body></html>',
    );
    fs.writeFileSync(
      path.join(root, 'public', '.vite', 'manifest.json'),
      JSON.stringify({
        'index.html': { file: 'assets/index.js', isEntry: true },
        'src/pages/report.tsx': { file: 'assets/report.js', imports: ['index.html', '_charts.js'] },
        '_charts.js': { file: 'assets/charts.js' },
        'src/layouts/dashboard-layout.tsx': {
          file: 'assets/dashboard-layout.js',
          imports: ['index.html', '_charts.js'],
          dynamicImports: ['src/pages/report.tsx'],
        },
      }),
    );
    app = express();
    serveStatic(app, root);
  });

  afterAll(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('hints the report chunk and its imports on a report URL', async () => {
    const res = await request(app).get('/report/0b7e0a5e-1c1f-4b7e-9a11-3f0c8f1d2a44');
    expect(res.status).toBe(200);
    expect(res.text).toContain('<link rel="modulepreload" crossorigin href="/assets/report.js">');
    expect(res.text).toContain('href="/assets/charts.js"');
    expect(res.text.indexOf('modulepreload')).toBeLessThan(res.text.indexOf('</head>'));
  });

  it('hints the dashboard layout and the report on a dashboard report URL, once each', async () => {
    const res = await request(app).get('/dashboard/report/abc');
    expect(res.text).toContain('href="/assets/dashboard-layout.js"');
    expect(res.text).toContain('href="/assets/report.js"');
    expect(res.text.match(/charts\.js/g)).toHaveLength(1);
  });

  it('adds nothing to other shell routes', async () => {
    const res = await request(app).get('/dashboard');
    expect(res.text).not.toContain('modulepreload');
  });
});

// The report page is client-rendered, so its shell used to paint nothing
// until the JavaScript and the data had both arrived. With the placeholder
// (the SSR bundle's renderReportShell) the browser paints the page's outline
// straight from the HTML.
describe('serveStatic report shell placeholder', () => {
  let root: string;

  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'genready-static-placeholder-'));
    fs.mkdirSync(path.join(root, 'public', '.vite'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'public', 'index.html'),
      '<!doctype html><html><head><title>x</title></head><body><div id="root"></div></body></html>',
    );
    fs.writeFileSync(
      path.join(root, 'public', '.vite', 'manifest.json'),
      JSON.stringify({
        'index.html': { file: 'assets/index.js', isEntry: true },
        'src/pages/report.tsx': { file: 'assets/report.js', imports: ['index.html'] },
        'src/layouts/dashboard-layout.tsx': {
          file: 'assets/dashboard-layout.js',
          imports: ['index.html'],
        },
      }),
    );
  });

  afterAll(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  const PLACEHOLDER = '<div class="skeleton">Loading report...</div>';

  it('puts the placeholder inside #root of a report page', async () => {
    const app = express();
    serveStatic(app, root, { reportShellMarkup: PLACEHOLDER });
    const res = await request(app).get('/report/0b7e0a5e-1c1f-4b7e-9a11-3f0c8f1d2a44');
    expect(res.status).toBe(200);
    expect(res.text).toContain(`<div id="root">${PLACEHOLDER}</div>`);
    expect(res.text).toContain('href="/assets/report.js"');
  });

  it('leaves the dashboard report and other shells empty', async () => {
    const app = express();
    serveStatic(app, root, { reportShellMarkup: PLACEHOLDER });
    for (const url of ['/dashboard/report/abc', '/dashboard']) {
      const res = await request(app).get(url);
      expect(res.text).toContain('<div id="root"></div>');
      expect(res.text).not.toContain('Loading report');
    }
  });

  it('serves the empty shell when no placeholder was rendered', async () => {
    const app = express();
    serveStatic(app, root);
    const res = await request(app).get('/report/abc');
    expect(res.text).toContain('<div id="root"></div>');
  });
});

// They are built for debugging on the server and hold the source of the client.
describe('source maps', () => {
  let root: string;
  let server: http.Server;

  beforeAll(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'genready-maps-'));
    fs.mkdirSync(path.join(root, 'public', 'assets'), { recursive: true });
    fs.writeFileSync(path.join(root, 'public', 'index.html'), '<!doctype html><div id="root">');
    fs.writeFileSync(path.join(root, 'public', 'sitemap.txt'), 'a text');
    for (const name of ['a.js.map', 'a.js.map.br', 'a.js.map.gz'])
      fs.writeFileSync(path.join(root, 'public', 'assets', name), '{"sources":[]}');
    const app = express();
    useAssets(app, root);
    serveStatic(app, root);
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
  });
  afterAll(() => {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  /** The address as it is: supertest would clean it up. */
  const get = (address: string) =>
    new Promise<{ status?: number; body: string }>((resolve, reject) => {
      const { port } = server.address() as AddressInfo;
      http
        .get({ host: '127.0.0.1', port, path: address }, (res) => {
          let body = '';
          res.on('data', (part) => (body += part));
          res.on('end', () => resolve({ status: res.statusCode, body }));
        })
        .on('error', reject);
    });

  it.each([
    '/assets/a.js.map',
    '/assets/a.js.map.br',
    '/assets/a.js.map.gz',
    '/%61ssets/a.js.map',
    '//assets/a.js.map',
    '/x/../assets/a.js.map',
    '/x/../assets/a.js.%6Dap',
    '/%61ssets/a.js.map.br',
  ])('are never sent: %s', async (address) => {
    const { status, body } = await get(address);
    expect(status).toBeGreaterThanOrEqual(400);
    expect(body).not.toContain('sources');
  });

  it('leave the other files alone', async () => {
    expect((await get('/sitemap.txt')).body).toBe('a text');
  });
});
