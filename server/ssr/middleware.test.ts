import { describe, it, expect, vi, beforeEach } from 'vitest';
import { validateHeaderValue } from 'node:http';
vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../storage', () => ({
  storage: {
    getArticleBySlug: vi.fn(async () => undefined),
    getArticles: vi.fn(async () => ({ articles: [] })),
    getBlogSubcategories: vi.fn(async () => []),
  },
}));

import { createSsrMiddleware } from './middleware';
import { cacheClear, cachePurgeSection, cacheSize } from './htmlCache';
import { storage } from '../storage';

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
  // Restore the module-level default (no such article) after tests that
  // stub a published one.
  vi.mocked(storage.getArticleBySlug).mockResolvedValue(undefined);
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

  it("adds the route's own chunk preload hints to the document", async () => {
    const preloadTagsFor = vi.fn(
      (route: { clientModule: string }) =>
        `<link rel="modulepreload" crossorigin href="/assets/${route.clientModule.split('/').pop()}.js">`,
    );
    const mw = createSsrMiddleware({
      renderApp: async () => '<h1>Privacy</h1>',
      assetTags: '<script type="module" src="/assets/index.js"></script>',
      preloadTagsFor,
    });
    const res = fakeRes();
    await mw(get('/privacy'), res, vi.fn());
    expect(res.body).toContain('href="/assets/privacy.tsx.js"');
    expect(res.body).toContain('src="/assets/index.js"');
  });

  it('does not keep a page when an article changes while it renders', async () => {
    const mw = createSsrMiddleware({
      renderApp: async () => {
        cachePurgeSection('/blog');
        return '<h1>Old</h1>';
      },
      assetTags: '',
    });
    const res = fakeRes();
    await mw(get('/privacy'), res, vi.fn());
    expect(res.body).toContain('<h1>Old</h1>');
    expect(cacheSize()).toBe(0);
  });

  it('substitutes the per-request nonce and leaves no placeholder behind', async () => {
    const mw = createSsrMiddleware({ renderApp: async () => '', assetTags: '' });
    const res = fakeRes();
    await mw(get('/privacy'), res, vi.fn());
    expect(res.body).toContain('nonce="NONCE1"');
    expect(res.body).not.toContain('__SSR_CSP_NONCE__');
  });

  // Security audit run-1: article HTML is rendered unsanitized into appHtml.
  // If it carries the literal public placeholder, the nonce must not land on
  // it, or a CMS editor gets a script that passes the CSP.
  it('does not give the nonce to a placeholder that comes from page content', async () => {
    const injected = '<script nonce="__SSR_CSP_NONCE__">alert(1)</script>';
    const mw = createSsrMiddleware({ renderApp: async () => injected, assetTags: '' });
    for (let i = 0; i < 2; i++) {
      const res = fakeRes();
      await mw(get('/privacy'), res, vi.fn());
      expect(res.body).not.toContain('nonce="NONCE1">alert(1)');
      // Only our own two: the query state and the script that keeps an early Enter.
      expect(res.body.split('nonce="NONCE1"').length - 1).toBe(2);
    }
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
    // A crash is not a missing page: the fallback must still answer 200.
    expect(res.locals.ssrNotFound).toBeUndefined();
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

  it('varies on Accept and links the markdown version, fresh and from cache', async () => {
    const mw = createSsrMiddleware({ renderApp: async () => '<h1>Privacy</h1>', assetTags: '' });
    for (let i = 0; i < 2; i++) {
      const res = fakeRes();
      await mw(get('/privacy/'), res, vi.fn());
      expect(res.headers['Vary']).toBe('Accept');
      expect(res.headers['Link']).toBe('</privacy>; rel="alternate"; type="text/markdown"');
    }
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
    // Tells the static fallback to answer 404 rather than a soft 200.
    expect(res.locals.ssrNotFound).toBe(true);
  });
});

// I4 regression coverage. The cache key used to be the raw request path while
// matchRoute normalized trailing slashes and decoded params, so every spelling
// of one article got its own entry: a guaranteed miss, a synchronous
// renderToString plus two DB round trips on the single shared process, and an
// eviction from the 500-entry LRU. The cache is the design's stated protection
// against exactly that.
describe('ssr cache key normalization', () => {
  const publishedArticle = {
    slug: 'x',
    title: 'X',
    excerpt: 'E',
    category: 'blog',
    status: 'published',
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any;

  beforeEach(() => {
    process.env.SSR_ROUTES = '/blog/:slug';
    vi.mocked(storage.getArticleBySlug).mockResolvedValue(publishedArticle);
  });

  it('serves every spelling of one article from a single cache entry', async () => {
    const renderApp = vi.fn(async () => '<h1>X</h1>');
    const mw = createSsrMiddleware({ renderApp, assetTags: '' });

    for (const url of ['/blog/x', '/blog/x/', '/blog/%78', '/blog/%78/', '/blog/x?utm=1']) {
      const res = fakeRes();
      await mw(get(url), res, vi.fn());
      expect(res.statusCode, `${url} should render`).toBe(200);
      expect(res.body, `${url} should return HTML`).toContain('<h1>X</h1>');
    }

    expect(renderApp).toHaveBeenCalledTimes(1);
    expect(cacheSize()).toBe(1);
  });

  it('renders against the canonical path, not the raw one', async () => {
    const renderApp = vi.fn(async () => '<h1>X</h1>');
    const mw = createSsrMiddleware({ renderApp, assetTags: '' });
    await mw(get('/blog/%78/'), fakeRes(), vi.fn());
    expect(renderApp).toHaveBeenCalledWith('/blog/x', expect.anything());
  });

  it('still keeps distinct articles in distinct entries', async () => {
    const renderApp = vi.fn(async () => '<h1>X</h1>');
    const mw = createSsrMiddleware({ renderApp, assetTags: '' });
    await mw(get('/blog/one'), fakeRes(), vi.fn());
    await mw(get('/blog/two'), fakeRes(), vi.fn());
    expect(renderApp).toHaveBeenCalledTimes(2);
    expect(cacheSize()).toBe(2);
  });
});

describe('ssr middleware Link header with unusual slugs', () => {
  beforeEach(() => {
    process.env.SSR_ROUTES = '/blog/:slug';
  });

  it.each([
    ['/blog/%D0%B0%D0%B1', '</blog/%D0%B0%D0%B1>'],
    ['/blog/a%3Eb,c;d', '</blog/a%3Eb,c;d>'],
    ['/blog/x%0D%0ASet-Cookie:%20a=b', '</blog/x%0D%0ASet-Cookie:%20a=b>'],
  ])('encodes %s so Node accepts the header, fresh and from cache', async (url, target) => {
    const slug = decodeURIComponent(url.slice('/blog/'.length));
    vi.mocked(storage.getArticleBySlug).mockResolvedValue({
      slug,
      title: 'T',
      excerpt: 'E',
      category: 'blog',
      status: 'published',
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
    const mw = createSsrMiddleware({ renderApp: async () => '<h1>T</h1>', assetTags: '' });
    for (let i = 0; i < 2; i++) {
      const res = fakeRes();
      await mw(get(url), res, vi.fn());
      expect(res.statusCode).toBe(200);
      expect(res.headers['Link']).toBe(`${target}; rel="alternate"; type="text/markdown"`);
      expect(() => validateHeaderValue('Link', res.headers['Link'])).not.toThrow();
    }
  });
});
