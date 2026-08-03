import { describe, it, expect, vi, beforeEach } from 'vitest';
vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../storage', () => ({
  storage: {
    getArticleBySlug: vi.fn(async () => undefined),
    getArticles: vi.fn(async () => ({ articles: [] })),
    getBlogSubcategories: vi.fn(async () => []),
  },
}));

import { createSsrMiddleware } from './middleware';
import { cacheClear } from './htmlCache';

function fakeRes() {
  const res: any = {
    statusCode: 200,
    headers: {} as Record<string, string>,
    body: '',
    locals: { cspNonce: 'NONCE1' },
  };
  res.status = (c: number) => {
    res.statusCode = c;
    return res;
  };
  res.set = (k: any, v?: any) => {
    if (typeof k === 'object') Object.assign(res.headers, k);
    else res.headers[k] = v;
    return res;
  };
  res.send = (b: string) => {
    res.body = b;
    return res;
  };
  return res;
}

const get = (url: string) => ({ originalUrl: url, method: 'GET' }) as any;

beforeEach(() => {
  cacheClear();
  process.env.SSR_ROUTES = '/privacy,/terms';
});

describe('ssr middleware', () => {
  it('renders an enabled route and includes its canonical', async () => {
    const mw = createSsrMiddleware({ renderApp: async () => '<h1>Privacy</h1>', assetTags: '' });
    const res = fakeRes();
    await mw(get('/privacy'), res, vi.fn());
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<h1>Privacy</h1>');
    expect(res.body).toContain('https://genready.ai/privacy');
  });

  it('substitutes the per-request nonce and leaves no placeholder behind', async () => {
    const mw = createSsrMiddleware({ renderApp: async () => '', assetTags: '' });
    const res = fakeRes();
    await mw(get('/privacy'), res, vi.fn());
    expect(res.body).toContain('nonce="NONCE1"');
    expect(res.body).not.toContain('__SSR_CSP_NONCE__');
  });

  it('passes through routes that are not enabled', async () => {
    const next = vi.fn();
    const mw = createSsrMiddleware({ renderApp: async () => '<h1>x</h1>', assetTags: '' });
    await mw(get('/pricing'), fakeRes(), next);
    expect(next).toHaveBeenCalled();
  });

  it('passes through non-GET requests', async () => {
    const next = vi.fn();
    const mw = createSsrMiddleware({ renderApp: async () => '<h1>x</h1>', assetTags: '' });
    await mw({ originalUrl: '/privacy', method: 'POST' } as any, fakeRes(), next);
    expect(next).toHaveBeenCalled();
  });

  it('falls back to the SPA shell instead of 500 when rendering throws', async () => {
    const next = vi.fn();
    const mw = createSsrMiddleware({
      renderApp: async () => {
        throw new Error('boom');
      },
      assetTags: '',
    });
    const res = fakeRes();
    await mw(get('/privacy'), res, next);
    expect(res.statusCode).not.toBe(500);
    expect(next).toHaveBeenCalled();
  });

  it('serves the second request from cache without re-rendering', async () => {
    const renderApp = vi.fn(async () => '<h1>Privacy</h1>');
    const mw = createSsrMiddleware({ renderApp, assetTags: '' });
    await mw(get('/privacy'), fakeRes(), vi.fn());
    await mw(get('/privacy'), fakeRes(), vi.fn());
    expect(renderApp).toHaveBeenCalledTimes(1);
  });

  it('sets a cacheable Cache-Control header', async () => {
    const mw = createSsrMiddleware({ renderApp: async () => '', assetTags: '' });
    const res = fakeRes();
    await mw(get('/privacy'), res, vi.fn());
    expect(res.headers['Cache-Control']).toContain('public');
  });

  // Carried from the Task 8 review: matchRoute calls decodeURIComponent while
  // matching the `:slug` segment of an article pattern, which throws a
  // URIError on malformed percent-encoding. The middleware calls matchRoute
  // on the raw, attacker-controlled URL before its main try block, so an
  // unguarded call here is a 500 on any crawler or bot that sends a malformed
  // path. Verified this actually reaches matchRoute unguarded would throw:
  // removing the try/catch around the matchRoute call in middleware.ts makes
  // this test fail with an unhandled URIError instead of a passing next().
  it('calls next() without throwing when the path has malformed percent-encoding', async () => {
    const next = vi.fn();
    const mw = createSsrMiddleware({ renderApp: async () => '<h1>x</h1>', assetTags: '' });
    await expect(mw(get('/blog/%zz'), fakeRes(), next)).resolves.not.toThrow();
    expect(next).toHaveBeenCalled();
  });

  // A missing/unpublished article makes route.load() resolve to null (see
  // routes.ts / routes.test.ts). The middleware must treat that exactly like
  // a route miss - fall through to next() - rather than rendering a hollow
  // page from whatever partial data it has. Enable an article pattern here
  // (the default beforeEach only turns on static routes) and rely on the
  // shared getArticleBySlug mock, which always resolves to undefined.
  it('calls next() when the matched route resolves no content, instead of rendering', async () => {
    process.env.SSR_ROUTES = '/privacy,/terms,/blog/:slug';
    const next = vi.fn();
    const renderApp = vi.fn(async () => '<h1>should never render</h1>');
    const mw = createSsrMiddleware({ renderApp, assetTags: '' });
    const res = fakeRes();
    await mw(get('/blog/missing-or-unpublished'), res, next);
    expect(next).toHaveBeenCalled();
    expect(renderApp).not.toHaveBeenCalled();
    expect(res.body).toBe('');
  });
});
