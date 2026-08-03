import { describe, it, expect, vi, beforeEach } from 'vitest';
vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../storage', () => ({
  storage: {
    // Real signature is (category, slug) - see server/storage.ts:700.
    getArticleBySlug: vi.fn(async (category: string, slug: string) => {
      if (slug === 'known') {
        return { slug: 'known', title: 'Known', excerpt: 'E', category, status: 'published' };
      }
      if (slug === 'draft-post') {
        return { slug: 'draft-post', title: 'Draft', excerpt: 'E', category, status: 'draft' };
      }
      return undefined;
    }),
    getArticles: vi.fn(async () => ({
      articles: [{ slug: 'known', title: 'Known' }],
      total: 1,
    })),
    getBlogSubcategories: vi.fn(async () => [
      { id: 'sub-1', name: 'GEO', slug: 'geo', sortOrder: 0 },
    ]),
  },
}));

import { storage } from '../storage';
import { matchRoute, enabledRoutes, SSR_ROUTES } from './routes';

beforeEach(() => {
  vi.mocked(storage.getArticles).mockClear();
  vi.mocked(storage.getArticleBySlug).mockClear();
  vi.mocked(storage.getBlogSubcategories).mockClear();
});

describe('matchRoute', () => {
  it('matches a static route with no params', () => {
    expect(matchRoute('/pricing')?.route.pattern).toBe('/pricing');
  });

  it('extracts the slug from an article route', () => {
    const m = matchRoute('/blog/llms-txt');
    expect(m?.route.pattern).toBe('/blog/:slug');
    expect(m?.params.slug).toBe('llms-txt');
  });

  it('extracts different params for different paths against the same pattern', () => {
    // Guards against a matcher that captures once and reuses the value
    // instead of reading each path's own segment.
    expect(matchRoute('/blog/aaa')?.params.slug).toBe('aaa');
    expect(matchRoute('/blog/bbb')?.params.slug).toBe('bbb');
  });

  it('does not match app routes', () => {
    for (const p of ['/dashboard', '/admin', '/settings', '/report/abc']) {
      expect(matchRoute(p)).toBeNull();
    }
  });

  it('ignores query strings', () => {
    expect(matchRoute('/blog?page=2')?.route.pattern).toBe('/blog');
  });
});

describe('route loaders', () => {
  it('returns meta with a route-specific canonical for a static route', async () => {
    const m = matchRoute('/terms')!;
    const loaded = await m.route.load(m.params);
    expect(loaded?.meta.canonical).toBe('https://genready.ai/terms');
    expect(loaded?.entries).toEqual([]);
  });

  it('prefetches an article under the exact client query key', async () => {
    const m = matchRoute('/blog/known')!;
    const loaded = await m.route.load(m.params);
    expect(loaded!.entries.map((e) => e.queryKey.join('/'))).toContain('/api/articles/blog/known');
    expect(loaded!.meta.title).toBe('Known | GenReady');
  });

  it('also seeds the category list under the client list query key', async () => {
    const m = matchRoute('/blog/known')!;
    const loaded = await m.route.load(m.params);
    expect(loaded!.entries.map((e) => e.queryKey.join('/'))).toContain('/api/articles/blog');
  });

  it('returns null for a missing article so the caller can fall through', async () => {
    const m = matchRoute('/blog/missing')!;
    expect(await m.route.load(m.params)).toBeNull();
  });

  it('returns null for a real but unpublished article, matching the public API 404', async () => {
    // GET /api/articles/:category/:slug 404s when article.status !== 'published'
    // (server/routes/articles.ts:417). The loader calls storage directly, so it
    // has to enforce that same rule itself or SSR would render and index drafts.
    const m = matchRoute('/blog/draft-post')!;
    expect(await m.route.load(m.params)).toBeNull();
  });

  it('requests only published articles for a category list, matching GET /api/articles', async () => {
    // GET /api/articles always passes status: 'published' (server/routes/articles.ts:376).
    const m = matchRoute('/blog')!;
    await m.route.load(m.params);
    expect(storage.getArticles).toHaveBeenCalledWith({ category: 'blog', status: 'published' });
  });

  it('requests only published articles for the related-list fetch on an article page', async () => {
    const m = matchRoute('/blog/known')!;
    await m.route.load(m.params);
    expect(storage.getArticles).toHaveBeenCalledWith({ category: 'blog', status: 'published' });
  });

  it('prefetches blog subcategories under the exact client query key for /blog', async () => {
    // client/src/pages/blog-list.tsx:232 reads queryKey ['/api/blog-subcategories']
    // and expects a SubcategoriesResponse shape ({ subcategories }). Without this,
    // renderToString's no-Suspense render ships the category chips empty.
    const m = matchRoute('/blog')!;
    const loaded = await m.route.load(m.params);
    const entry = loaded!.entries.find((e) => e.queryKey.join('/') === '/api/blog-subcategories');
    expect(entry).toBeDefined();
    expect(entry!.data).toEqual({
      subcategories: [{ id: 'sub-1', name: 'GEO', slug: 'geo', sortOrder: 0 }],
    });
  });

  it('does not prefetch blog subcategories for /help', async () => {
    // Only blog-list.tsx reads this key - help-list has no subcategory filter,
    // so /help should never spend a query on it.
    const m = matchRoute('/help')!;
    const loaded = await m.route.load(m.params);
    expect(storage.getBlogSubcategories).not.toHaveBeenCalled();
    expect(loaded!.entries.some((e) => e.queryKey.join('/') === '/api/blog-subcategories')).toBe(
      false,
    );
  });
});

describe('enabledRoutes', () => {
  it('is empty when the env var is unset', () => {
    expect(enabledRoutes(undefined).size).toBe(0);
  });

  it('parses a comma separated list', () => {
    const set = enabledRoutes('/privacy, /terms');
    expect(set.has('/privacy')).toBe(true);
    expect(set.has('/terms')).toBe(true);
  });

  it('enables everything for the * wildcard', () => {
    expect(enabledRoutes('*').size).toBe(SSR_ROUTES.length);
  });
});
