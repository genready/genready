import * as cheerio from 'cheerio';
import { textUpTo } from '../utils/boundedText';
import { loadHtml } from '../utils/htmlDepth';

export type PageType =
  | 'homepage'
  | 'blog_post'
  | 'collection'
  | 'product'
  | 'landing'
  | 'documentation'
  | 'informational'
  | 'utility';

const UTILITY_PATTERNS: readonly RegExp[] = [
  /\/contact/i,
  /\/privacy/i,
  /\/terms/i,
  /\/cookie/i,
  /\/legal/i,
  /\/gdpr/i,
  /\/imprint/i,
  /\/dpa/i,
];

const BLOG_PATTERNS: readonly RegExp[] = [
  /\/blog\//i,
  /\/news\//i,
  /\/posts?\//i,
  /\/articles?\//i,
  /\/stories?\//i,
];

const PRODUCT_PATTERNS: readonly RegExp[] = [
  /\/products?\//i,
  /\/shop\//i,
  /\/store\//i,
  /\/item\//i,
];

const DOC_PATTERNS: readonly RegExp[] = [
  /\/docs?\//i,
  /\/documentation\//i,
  /\/api\//i,
  /\/guides?\//i,
  /\/reference\//i,
];

export function classifyByUrlPattern(url: string, _hostname: string): PageType {
  let pathname: string;
  try {
    pathname = new URL(url).pathname;
  } catch {
    return 'informational';
  }

  if (pathname === '/' || pathname === '') return 'homepage';

  if (UTILITY_PATTERNS.some((r) => r.test(pathname))) return 'utility';
  if (BLOG_PATTERNS.some((r) => r.test(pathname))) return 'blog_post';
  if (PRODUCT_PATTERNS.some((r) => r.test(pathname))) return 'product';
  if (DOC_PATTERNS.some((r) => r.test(pathname))) return 'documentation';

  return 'informational';
}

export function classifyByHtml(html: string, url: string, hostname: string): PageType {
  const urlFallback = classifyByUrlPattern(url, hostname);
  // The root is the homepage whatever its schema says (a SaaS front page
  // often declares SoftwareApplication, a posts index CollectionPage).
  if (urlFallback === 'homepage') return 'homepage';

  const $ = loadHtml(html);

  // 1. JSON-LD schema — most reliable signal when present. Gather every
  //    block first: a page-level type in one block outranks an item type in
  //    another.
  const types = $('script[type="application/ld+json"]')
    .map((_, el) => $(el).text())
    .get()
    .flatMap((raw) => {
      try {
        return collectSchemaTypes(JSON.parse(raw) as unknown);
      } catch {
        return []; // ignore malformed schema JSON
      }
    });
  const fromSchema = classifyBySchemaTypes(types);
  if (fromSchema) return fromSchema;

  // 2. OpenGraph type — sites without JSON-LD often still set og:type.
  const ogType = ($('meta[property="og:type"]').attr('content') ?? '').toLowerCase();
  if (ogType === 'article') return 'blog_post';
  if (ogType === 'product') return 'product';

  // 3. article:published_time (Facebook/OpenGraph article meta). Present on
  //    virtually every WordPress / Ghost / Substack post.
  if ($('meta[property="article:published_time"]').length > 0) return 'blog_post';
  if ($('meta[property="article:author"]').length > 0 && urlFallback !== 'utility') {
    return 'blog_post';
  }

  // 4. <article> tag is a strong blog signal — but don't override strong URL
  //    signals like utility, product, or documentation paths.
  if ($('article').length > 0 && urlFallback === 'informational') {
    return 'blog_post';
  }

  // 5. Long-form content + heading structure heuristic. Blog posts almost
  //    always have substantial body text and a clear heading hierarchy,
  //    whereas marketing / utility / listing pages are typically shorter
  //    and use headings decoratively. Conservative thresholds so we don't
  //    flag a meaty /about page as a blog.
  if (hasLongFormArticleShape($) && urlFallback === 'informational') {
    return 'blog_post';
  }

  return urlFallback;
}

/**
 * The page type a set of JSON-LD types declares, or null.
 *
 * A CollectionPage says what the page itself is, so it beats the items it
 * lists (a category page of Products is still a category page). It also beats
 * og:type=article, which Yoast sets on archives and posts alike.
 */
function classifyBySchemaTypes(types: string[]): PageType | null {
  const has = (re: RegExp) => types.some((t) => re.test(t));
  if (has(/^(CollectionPage|SearchResultsPage)$/i)) return 'collection';
  if (has(/^Product(Page)?$/i)) return 'product';
  if (has(/^(Article|NewsArticle|BlogPosting|TechArticle|ScholarlyArticle|Report)$/i)) {
    return 'blog_post';
  }
  // An app block on a tutorial or a docs page does not make it a product page.
  if (has(/^(SoftwareApplication|WebApplication|MobileApplication)$/i)) return 'product';
  return null;
}

/** Text read to see if a page has the length of an article: the limit is 1,500 characters. */
const MAX_SHAPE_TEXT = 1_000_000;

function hasLongFormArticleShape($: ReturnType<typeof cheerio.load>): boolean {
  // Prefer <main> / <article> as the text container; fall back to <body>
  // so we don't include nav / footer text in the length measurement.
  const scope =
    $('main').length > 0 ? $('main') : $('article').length > 0 ? $('article') : $('body');
  const text = textUpTo(scope.toArray(), MAX_SHAPE_TEXT).replace(/\s+/g, ' ').trim();
  if (text.length < 1500) return false;
  const h1 = $('h1').length;
  const h2 = $('h2').length;
  if (h1 < 1 || h2 < 2) return false;
  return true;
}

// -------------------- Combined multi-signal classifier --------------------

export interface ClassifySignals {
  url: string;
  hostname: string;
  /** Raw HTML, when this URL was one of the sampled pages. */
  html?: string;
  /** True when the URL appeared in the site's RSS / Atom feed — highest confidence blog signal. */
  inFeed?: boolean;
  /** The sitemap URL this entry was discovered in (e.g. "https://…/post-sitemap.xml"). */
  sitemapSource?: string;
  /** Page type inferred from sampled URLs that share this URL's shape. */
  templateType?: PageType;
}

export interface ClassifyResult {
  pageType: PageType;
  /** 0–1. How confident the classifier is. */
  confidence: number;
  /** Which signal produced this classification. */
  source: 'url-pattern' | 'feed' | 'sitemap-name' | 'html' | 'template';
}

export function classifyWithSignals(s: ClassifySignals): ClassifyResult {
  const pattern = classifyByUrlPattern(s.url, s.hostname);

  // Fast path: homepage and utility are structural — nothing else should
  // override them. A feed or schema rarely emits /contact or /privacy.
  if (pattern === 'homepage' || pattern === 'utility') {
    return { pageType: pattern, confidence: 0.95, source: 'url-pattern' };
  }

  // 1. Feed membership → almost certainly a blog post
  if (s.inFeed) {
    return { pageType: 'blog_post', confidence: 0.98, source: 'feed' };
  }

  // 2. Sitemap filename — e.g. post-sitemap.xml
  if (s.sitemapSource) {
    const type = classifyBySitemapName(s.sitemapSource);
    if (type) {
      return { pageType: type, confidence: 0.92, source: 'sitemap-name' };
    }
  }

  // 3. Direct HTML signals (only available for sampled URLs)
  if (s.html) {
    const htmlType = classifyByHtml(s.html, s.url, s.hostname);
    if (htmlType !== 'informational') {
      return { pageType: htmlType, confidence: 0.9, source: 'html' };
    }
  }

  // 4. Template propagation: if sampled URLs with the same shape were
  //    consistently classified as X, apply X to this one too — unless this
  //    specific URL looks like a short marketing slug (/about, /pricing,
  //    /careers), in which case we refuse to propagate blog_post to it.
  if (s.templateType && s.templateType !== 'informational') {
    const skipTemplate = s.templateType === 'blog_post' && looksLikeMarketingSlug(s.url);
    if (!skipTemplate) {
      return { pageType: s.templateType, confidence: 0.75, source: 'template' };
    }
  }

  // 5. Fallback — URL pattern (blog/, product/, docs/)
  return { pageType: pattern, confidence: 0.5, source: 'url-pattern' };
}

/** Taxonomy archives: Yoast category-sitemap.xml, WordPress core wp-sitemap-taxonomies-category-1.xml. */
const TAXONOMY_SITEMAP =
  /^(wp-sitemap-taxonomies-)?(category|categories|tag|tags|post_tag|product_cat|product_tag|collections?|topics?)([-_]?sitemap|-\d|\.xml)/;

function classifyBySitemapName(sitemapUrl: string): PageType | null {
  const name = sitemapUrl.toLowerCase();
  // Judge taxonomy by file name, so /blog/category-sitemap.xml is not a blog sitemap.
  const file = name.split(/[?#]/)[0].split('/').pop() ?? '';
  if (TAXONOMY_SITEMAP.test(file)) return 'collection';
  // The rest also read the host and directories (blog.example.com/sitemap.xml).
  if (/(^|[/_-])(post|blog|article|news|story|stories)/.test(name)) return 'blog_post';
  if (/(^|[/_-])(product|shop|store)/.test(name)) return 'product';
  if (/(^|[/_-])(doc|documentation|guide|reference)/.test(name)) return 'documentation';
  if (/(^|[/_-])(landing)/.test(name)) return 'landing';
  return null;
}

// Matches a leading URL segment that looks like a language / locale code.
// The 2-letter check keeps false positives low (3-letter segments like "foo"
// would otherwise match). Accepts locale variants such as "en-US", "pt-BR",
// "zh-Hant". We only treat the segment as a language code when at least one
// more segment follows — a single-segment URL like "/en" is more likely to
// be a real content page than a redirect stub, so we leave it alone.
const LANG_CODE_RE = /^[a-z]{2}(-[A-Za-z0-9]{2,4})?$/;

/**
 * A coarse URL "shape" used for template propagation. URLs that share a
 * shape are likely rendered by the same backend template (same CMS post
 * template, same product page, etc.). A leading language-code segment is
 * stripped so localized URL variants cluster together — `/en/blog/foo`
 * and `/fr/blog/foo` share the same shape.
 */
export function urlShape(url: string): string {
  try {
    const segments = new URL(url).pathname.split('/').filter(Boolean);
    if (segments.length >= 2 && LANG_CODE_RE.test(segments[0])) {
      segments.shift();
    }
    if (segments.length === 0) return '__root__';
    if (segments.length === 1) return '__slug__';
    return `d${segments.length}:${segments[0]}`;
  } catch {
    return '__unknown__';
  }
}

/**
 * Short, unhyphenated root slugs (/about, /pricing, /careers, /team) are
 * overwhelmingly marketing pages even when the majority of their siblings
 * are blog posts. Refusing to template-propagate blog_post to these slugs
 * keeps `computeTemplateTypes` useful on mixed sites without a majority-vote
 * escape hatch.
 */
function looksLikeMarketingSlug(url: string): boolean {
  try {
    const segments = new URL(url).pathname.split('/').filter(Boolean);
    if (segments.length >= 2 && LANG_CODE_RE.test(segments[0])) segments.shift();
    if (segments.length !== 1) return false;
    const slug = segments[0];
    return slug.length < 12 && !slug.includes('-');
  } catch {
    return false;
  }
}

export interface SampledClassification {
  url: string;
  pageType: PageType;
}

/**
 * Given the HTML-classified sample set, return a map of URL shape → the
 * dominant page type for that shape. We require at least 2 samples in a
 * shape and ≥ 50% agreement to propagate — otherwise false positives
 * spread unchecked.
 */
export function computeTemplateTypes(sampled: SampledClassification[]): Map<string, PageType> {
  const shapeBuckets = new Map<string, PageType[]>();
  for (const s of sampled) {
    const shape = urlShape(s.url);
    const arr = shapeBuckets.get(shape) ?? [];
    arr.push(s.pageType);
    shapeBuckets.set(shape, arr);
  }
  const templates = new Map<string, PageType>();
  for (const [shape, types] of Array.from(shapeBuckets.entries())) {
    if (types.length < 2) continue;
    const counts = new Map<PageType, number>();
    for (const t of types) counts.set(t, (counts.get(t) ?? 0) + 1);
    let winner: PageType | null = null;
    let winnerCount = 0;
    for (const [t, c] of Array.from(counts.entries())) {
      if (t === 'informational') continue; // never propagate the fallback
      if (c > winnerCount) {
        winner = t;
        winnerCount = c;
      }
    }
    if (winner && winnerCount / types.length >= 0.5) {
      templates.set(shape, winner);
    }
  }
  return templates;
}

function collectSchemaTypes(node: unknown, acc: string[] = []): string[] {
  if (!node) return acc;
  if (Array.isArray(node)) {
    node.forEach((n) => collectSchemaTypes(n, acc));
    return acc;
  }
  if (typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    const t = obj['@type'];
    if (typeof t === 'string') acc.push(t);
    else if (Array.isArray(t)) t.forEach((v) => typeof v === 'string' && acc.push(v));
    if (obj['@graph']) collectSchemaTypes(obj['@graph'], acc);
  }
  return acc;
}
