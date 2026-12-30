import { storage } from '../storage';
import { staticPageMeta, articlePageMeta, type PageMeta } from '@shared/pageMeta';
import { ARTICLE_LIST_LIMIT, NEWEST_ARTICLES, NEWEST_ARTICLES_KEY } from '@shared/articleList';
import { isHiddenPage } from '@shared/selfHostPages';
import { TTL } from './htmlCache';

export interface PrefetchEntry {
  queryKey: readonly unknown[];
  data: unknown;
}

export interface SsrRoute {
  pattern: string;
  /**
   * The page module this route renders, as a Vite manifest key (relative to
   * client/). The SSR document preloads its chunk (server/ssr/assetManifest.ts);
   * client/src/app-lazy-routes.test.ts checks it matches App.tsx.
   */
  clientModule: string;
  ttlMs: number | null;
  load(
    params: Record<string, string>,
  ): Promise<{ entries: PrefetchEntry[]; meta: PageMeta } | null>;
}

// GET /api/articles and GET /api/articles/:category/:slug both restrict
// results to published articles (server/routes/articles.ts). Prefetch here
// calls storage directly instead of going through those routes, so it has to
// repeat that same filter or SSR would render, cache, and index draft content
// that the public API 404s on.
const PUBLISHED = 'published';

function staticRoute(pattern: string, clientModule: string): SsrRoute {
  return {
    pattern,
    clientModule,
    ttlMs: TTL.static,
    load: async () => {
      const meta = staticPageMeta(pattern);
      return meta ? { entries: [], meta } : null;
    },
  };
}

/** The home page does not wait longer than this for its three articles. */
const NEWEST_WAIT_MS = 1500;

/** The three newest articles without their texts, or nothing when the database fails or is slow. */
async function newestArticles(): Promise<PrefetchEntry[]> {
  let timer: NodeJS.Timeout | undefined;
  const tooSlow = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('The articles took too long')), NEWEST_WAIT_MS);
  });
  try {
    const { articles } = await Promise.race([
      storage.getArticles({ category: 'blog', status: PUBLISHED, limit: NEWEST_ARTICLES }),
      tooSlow,
    ]);
    const cards = articles.map(
      ({ id, slug, title, excerpt, featuredImage, publishedAt, createdAt }) => ({
        id,
        slug,
        title,
        excerpt,
        featuredImage,
        publishedAt,
        createdAt,
      }),
    );
    return [{ queryKey: NEWEST_ARTICLES_KEY, data: { articles: cards } }];
  } catch (error) {
    console.error('[ssr] The home page has no articles:', error);
    return [];
  } finally {
    clearTimeout(timer);
  }
}

const HOME_ROUTE: SsrRoute = {
  pattern: '/',
  clientModule: 'src/pages/home.tsx',
  ttlMs: TTL.content,
  load: async () => {
    const meta = staticPageMeta('/');
    return meta ? { entries: await newestArticles(), meta } : null;
  },
};

function listRoute(category: 'blog' | 'help'): SsrRoute {
  return {
    pattern: `/${category}`,
    clientModule: `src/pages/${category}-list.tsx`,
    ttlMs: TTL.content,
    load: async () => {
      const list = await storage.getArticles({
        category,
        status: PUBLISHED,
        limit: ARTICLE_LIST_LIMIT,
      });
      const meta = staticPageMeta(`/${category}`);
      if (!meta) return null;
      const entries: PrefetchEntry[] = [{ queryKey: ['/api/articles', category], data: list }];
      if (category === 'blog') {
        // client/src/pages/blog-list.tsx:232 queries ['/api/blog-subcategories']
        // to render the topic filter chips. entry-server.tsx uses plain
        // synchronous renderToString with no Suspense, so an un-prefetched
        // query renders empty in the server HTML - non-JS crawlers would never
        // see the chips. Mirror the exact response shape of
        // GET /api/blog-subcategories (server/routes/blogSubcategories.ts:18-26:
        // `res.json({ subcategories })`) so the seeded cache entry matches what
        // the client's useQuery<SubcategoriesResponse> expects.
        const subcategories = await storage.getBlogSubcategories();
        entries.push({ queryKey: ['/api/blog-subcategories'], data: { subcategories } });
      }
      return { entries, meta };
    },
  };
}

function articleRoute(category: 'blog' | 'help'): SsrRoute {
  return {
    pattern: `/${category}/:slug`,
    clientModule: 'src/pages/article.tsx',
    ttlMs: TTL.content,
    load: async (params) => {
      // storage.getArticleBySlug(category, slug) - server/storage.ts:700.
      const article = await storage.getArticleBySlug(category, params.slug);
      if (!article || article.status !== PUBLISHED) return null;
      const list = await storage.getArticles({
        category,
        status: PUBLISHED,
        limit: ARTICLE_LIST_LIMIT,
      });
      return {
        entries: [
          { queryKey: ['/api/articles', category, params.slug], data: article },
          { queryKey: ['/api/articles', category], data: list },
        ],
        meta: articlePageMeta({
          slug: article.slug,
          title: article.title,
          excerpt: article.excerpt,
          category,
          featuredImage: article.featuredImage,
        }),
      };
    },
  };
}

export const SSR_ROUTES: SsrRoute[] = [
  HOME_ROUTE,
  staticRoute('/pricing', 'src/pages/pricing.tsx'),
  staticRoute('/site-scans', 'src/pages/site-scans.tsx'),
  staticRoute('/ai-visibility', 'src/pages/ai-visibility.tsx'),
  staticRoute('/js-rendering', 'src/pages/js-rendering.tsx'),
  staticRoute('/ai-bot-visits', 'src/pages/ai-bot-visits.tsx'),
  staticRoute('/for-agencies', 'src/pages/for-agencies.tsx'),
  staticRoute('/wordpress', 'src/pages/wordpress.tsx'),
  staticRoute('/support', 'src/pages/support.tsx'),
  staticRoute('/privacy', 'src/pages/privacy.tsx'),
  staticRoute('/terms', 'src/pages/terms.tsx'),
  staticRoute('/refund', 'src/pages/refund.tsx'),
  staticRoute('/bot', 'src/pages/bot.tsx'),
  staticRoute('/how-the-score-works', 'src/pages/how-the-score-works.tsx'),
  staticRoute('/docs/api', 'src/pages/api-docs.tsx'),
  staticRoute('/docs/mcp', 'src/pages/mcp-docs.tsx'),
  listRoute('blog'),
  listRoute('help'),
  articleRoute('blog'),
  articleRoute('help'),
];

export interface RouteMatch {
  route: SsrRoute;
  params: Record<string, string>;
  /**
   * The single normalized spelling of this request: pattern segments verbatim,
   * `:param` segments replaced by their decoded value. `/blog/x`, `/blog/x/`,
   * `/blog/%78` and `/blog/%78/` all collapse to `/blog/x`.
   *
   * This is the HTML cache key. Using the raw path instead would give each
   * spelling its own entry, so every variant misses the cache - paying a
   * synchronous renderToString plus its DB round trips on the single shared
   * process - and evicts real entries from the 500-entry LRU.
   */
  canonicalPath: string;
}

/** Rebuild the canonical path from a matched pattern and its decoded params. */
function canonicalize(pattern: string, params: Record<string, string>): string {
  if (!pattern.includes(':')) return pattern;
  return pattern
    .split('/')
    .map((segment) => (segment.startsWith(':') ? params[segment.slice(1)] : segment))
    .join('/');
}

export function matchRoute(rawPath: string): RouteMatch | null {
  const path = rawPath
    .split('?')[0]
    .split('#')[0]
    .replace(/(.)\/$/, '$1');
  if (isHiddenPage(path)) return null;
  for (const route of SSR_ROUTES) {
    if (!route.pattern.includes(':')) {
      if (route.pattern === path) return { route, params: {}, canonicalPath: route.pattern };
      continue;
    }
    const patternParts = route.pattern.split('/');
    const pathParts = path.split('/');
    if (patternParts.length !== pathParts.length) continue;
    const params: Record<string, string> = {};
    let ok = true;
    for (let i = 0; i < patternParts.length; i++) {
      if (patternParts[i].startsWith(':')) {
        if (!pathParts[i]) {
          ok = false;
          break;
        }
        params[patternParts[i].slice(1)] = decodeURIComponent(pathParts[i]);
      } else if (patternParts[i] !== pathParts[i]) {
        ok = false;
        break;
      }
    }
    if (ok) return { route, params, canonicalPath: canonicalize(route.pattern, params) };
  }
  return null;
}

/** SSR_ROUTES env var: comma separated patterns, or `*` for all. Empty = off. */
export function enabledRoutes(env: string | undefined): Set<string> {
  if (!env || !env.trim()) return new Set();
  if (env.trim() === '*') return new Set(SSR_ROUTES.map((r) => r.pattern));
  return new Set(
    env
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );
}
