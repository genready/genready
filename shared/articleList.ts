/**
 * How many articles a public list page (/blog, /help) and the article page's
 * "related" query fetch in one request.
 *
 * GET /api/articles defaults to 20. The list pages used to rely on that
 * default, so /help rendered 20 of 39 help articles and every newer one was
 * missing from the page while still live at its own URL. The pages render the
 * whole category, so ask for all of it; the server clamps to this same ceiling
 * so the parameter cannot request an unbounded page.
 *
 * The SSR prefetch (server/ssr/routes.ts) must request the same number, or the
 * server-rendered list and the hydrated one disagree.
 */
export const ARTICLE_LIST_LIMIT = 200;

export function articleListUrl(category: 'blog' | 'help'): string {
  return `/api/articles?category=${category}&limit=${ARTICLE_LIST_LIMIT}`;
}

/**
 * Parse a client-supplied `limit`. Missing or invalid falls back to the
 * historical default of 20; anything above the ceiling is clamped to it.
 */
export function parseArticleListLimit(raw: unknown, fallback = 20): number {
  if (typeof raw !== 'string') return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.min(parsed, ARTICLE_LIST_LIMIT);
}

/** The newest blog articles on the home page. */
export const NEWEST_ARTICLES = 3;
/** Its own key: the list of the blog page has all articles, with their texts. */
export const NEWEST_ARTICLES_KEY = ['/api/articles', 'blog', { newest: NEWEST_ARTICLES }] as const;
export const NEWEST_ARTICLES_URL = `/api/articles?category=blog&limit=${NEWEST_ARTICLES}`;
