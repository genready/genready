import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import request from 'supertest';
import fs from 'fs';
import os from 'os';
import path from 'path';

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
      '/admin',
      '/profile',
      '/profile/billing',
      '/domains',
      '/domains/42/analyze',
      '/api-keys',
      '/scheduled-scans',
      '/dashboard',
      '/dashboard/overview',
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
    for (const p of ['/dashboard', '/settings', '/admin', '/profile/billing', '/api-keys']) {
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
