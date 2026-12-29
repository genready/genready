/**
 * Brings the public pages up to date after a change of an article, without a
 * restart of the app: a restart ends the running scans.
 */
import type { Article } from '@shared/schemas/articles';
import { isSelfHosted } from '../selfHost/mode';
import { cachePurgeSection } from '../ssr/htmlCache';
import { enabledRoutes, matchRoute } from '../ssr/routes';
import { dropPrerenderedPage, prerenderPage } from './prerender';

type ArticlePlace = Pick<Article, 'category' | 'slug' | 'status'>;

const listOf = ({ category }: ArticlePlace) => (category === 'help' ? '/help' : '/blog');
/** The pages that show a list of articles. The home page has the newest ones of the blog. */
const listPagesOf = (article: ArticlePlace) =>
  article.category === 'help' ? ['/help'] : ['/blog', '/'];
const pageOf = (article: ArticlePlace) => `${listOf(article)}/${article.slug}`;
const isLive = (article?: ArticlePlace | null) => article?.status === 'published';

/** SSR reads the article from the database for each page that is not in its cache. */
function isServedBySsr(urlPath: string): boolean {
  const match = matchRoute(urlPath);
  return match !== null && enabledRoutes(process.env.SSR_ROUTES).has(match.route.pattern);
}

/**
 * Call it after each write. `before` is null for a new article, and `after` is
 * null for a deleted one. The sitemap needs nothing: it reads the database for
 * each request.
 */
export function articleChanged(before?: ArticlePlace | null, after?: ArticlePlace | null): void {
  const lists = new Set(
    [before, after].flatMap((article) => (article ? listPagesOf(article) : [])),
  );
  for (const list of lists) cachePurgeSection(list);

  const page = after && isLive(after) ? pageOf(after) : null;
  if (before && pageOf(before) !== page) dropPrerenderedPage(pageOf(before));

  // A draft is on no page. A self-hosted copy has no prerendered pages.
  if ((!isLive(before) && !page) || isSelfHosted()) return;
  for (const path of page ? [page, ...lists] : lists) {
    if (!isServedBySsr(path)) prerenderPage(path);
  }
}
