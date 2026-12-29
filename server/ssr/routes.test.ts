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
import { APP_ROUTE_PATTERNS } from '@shared/appRoutes';
import { ARTICLE_LIST_LIMIT, NEWEST_ARTICLES, NEWEST_ARTICLES_KEY } from '@shared/articleList';
import { isNoIndexPath } from '../static';

beforeEach(() => {
  vi.mocked(storage.getArticles).mockClear();
  vi.mocked(storage.getArticleBySlug).mockClear();
  vi.mocked(storage.getBlogSubcategories).mockClear();
});

// A page is public when the server renders it. Every other page must stay out of a search index.
describe('X-Robots-Tag: noindex', () => {
  it('is on each page that the server does not render, and only on these', () => {
    const rendered = SSR_ROUTES.map((route) => route.pattern);
    const notRendered = APP_ROUTE_PATTERNS.filter((path) => !rendered.includes(path));
    expect(APP_ROUTE_PATTERNS.filter(isNoIndexPath)).toEqual(notRendered);
  });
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

// I4 regression coverage. The middleware keys the HTML cache on canonicalPath,
// so every spelling of one page has to collapse to a single string. Keying on
// the raw path gave `/blog/x`, `/blog/x/`, `/blog/%78` and hex-case variants
// their own entries: each one misses, pays a synchronous renderToString plus
// its DB round trips on the single shared process, and evicts a real entry
// from the 500-entry LRU.
describe('matchRoute canonicalPath', () => {
  it('collapses trailing-slash, percent-encoded and hex-case spellings', () => {
    const spellings = ['/blog/x', '/blog/x/', '/blog/%78', '/blog/%78/', '/blog/x?utm=1'];
    const keys = new Set(spellings.map((p) => matchRoute(p)!.canonicalPath));
    expect(keys).toEqual(new Set(['/blog/x']));
  });

  it('keeps different articles on different keys', () => {
    expect(matchRoute('/blog/aaa')!.canonicalPath).toBe('/blog/aaa');
    expect(matchRoute('/blog/bbb')!.canonicalPath).toBe('/blog/bbb');
  });

  it('does not collide across categories', () => {
    expect(matchRoute('/blog/same')!.canonicalPath).toBe('/blog/same');
    expect(matchRoute('/help/same')!.canonicalPath).toBe('/help/same');
  });

  it('returns the pattern itself for static routes', () => {
    expect(matchRoute('/pricing?ref=x')!.canonicalPath).toBe('/pricing');
    expect(matchRoute('/blog/')!.canonicalPath).toBe('/blog');
    expect(matchRoute('/')!.canonicalPath).toBe('/');
  });
});

describe('route loaders', () => {
  describe('of the home page', () => {
    const load = () => matchRoute('/')!.route.load({});

    it('adds the newest articles, without their long texts', async () => {
      vi.mocked(storage.getArticles).mockResolvedValueOnce({
        articles: [{ id: '1', slug: 'a', title: 'A', excerpt: 'E', content: '<p>Long</p>' }],
        total: 1,
      } as never);
      const { entries, meta } = (await load())!;
      expect(storage.getArticles).toHaveBeenCalledWith({
        category: 'blog',
        status: 'published',
        limit: NEWEST_ARTICLES,
      });
      expect(meta.canonical).toBe('https://genready.ai');
      expect(entries).toHaveLength(1);
      expect(entries[0].queryKey).toEqual(NEWEST_ARTICLES_KEY);
      expect(entries[0].data).toMatchObject({ articles: [{ slug: 'a', title: 'A' }] });
      expect(JSON.stringify(entries)).not.toContain('Long');
    });

    it('does not fill the list of the blog page, which has all articles', () => {
      expect(NEWEST_ARTICLES_KEY).not.toEqual(['/api/articles', 'blog']);
    });

    it('renders without articles when the database fails', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.mocked(storage.getArticles).mockRejectedValueOnce(new Error('down'));
      expect((await load())!.entries).toEqual([]);
    });

    it('renders without articles when the database is slow', async () => {
      vi.useFakeTimers();
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.mocked(storage.getArticles).mockReturnValueOnce(new Promise(() => {}));
      const loaded = load();
      await vi.advanceTimersByTimeAsync(2000);
      expect((await loaded)!.entries).toEqual([]);
      vi.useRealTimers();
    });
  });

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
    expect(storage.getArticles).toHaveBeenCalledWith({
      category: 'blog',
      status: 'published',
      // The whole category, same as the client's articleListUrl - the API's
      // default page of 20 is what hid half the help center.
      limit: ARTICLE_LIST_LIMIT,
    });
  });

  it('requests only published articles for the related-list fetch on an article page', async () => {
    const m = matchRoute('/blog/known')!;
    await m.route.load(m.params);
    expect(storage.getArticles).toHaveBeenCalledWith({
      category: 'blog',
      status: 'published',
      // The whole category, same as the client's articleListUrl - the API's
      // default page of 20 is what hid half the help center.
      limit: ARTICLE_LIST_LIMIT,
    });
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
