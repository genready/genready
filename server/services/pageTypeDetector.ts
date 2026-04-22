import * as cheerio from 'cheerio';

export type PageType =
  | 'homepage'
  | 'blog_post'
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

  const $ = cheerio.load(html);

  // 1. JSON-LD schema — most reliable signal when present
  const schemas = $('script[type="application/ld+json"]')
    .map((_, el) => $(el).text())
    .get();

  for (const raw of schemas) {
    try {
      const parsed: unknown = JSON.parse(raw);
      const types = collectSchemaTypes(parsed);
      if (types.some((t) => /^Product(Page)?$/i.test(t))) return 'product';
      if (
        types.some((t) =>
          /^(Article|NewsArticle|BlogPosting|TechArticle|ScholarlyArticle|Report)$/i.test(t),
        )
      ) {
        return 'blog_post';
      }
    } catch {
      // ignore malformed schema JSON
    }
  }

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

  return urlFallback;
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
  //    consistently classified as X, apply X to this one too.
  if (s.templateType && s.templateType !== 'informational') {
    return { pageType: s.templateType, confidence: 0.75, source: 'template' };
  }

  // 5. Fallback — URL pattern (blog/, product/, docs/)
  return { pageType: pattern, confidence: 0.5, source: 'url-pattern' };
}

function classifyBySitemapName(sitemapUrl: string): PageType | null {
  const name = sitemapUrl.toLowerCase();
  if (/(^|[/_-])(post|blog|article|news|story|stories)/.test(name)) return 'blog_post';
  if (/(^|[/_-])(product|shop|store)/.test(name)) return 'product';
  if (/(^|[/_-])(doc|documentation|guide|reference)/.test(name)) return 'documentation';
  if (/(^|[/_-])(landing)/.test(name)) return 'landing';
  return null;
}

/**
 * A coarse URL "shape" used for template propagation. URLs that share a
 * shape are likely rendered by the same backend template (same CMS post
 * template, same product page, etc.).
 */
export function urlShape(url: string): string {
  try {
    const segments = new URL(url).pathname.split('/').filter(Boolean);
    if (segments.length === 0) return '__root__';
    if (segments.length === 1) return '__slug__';
    return `d${segments.length}:${segments[0]}`;
  } catch {
    return '__unknown__';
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
export function computeTemplateTypes(
  sampled: SampledClassification[],
): Map<string, PageType> {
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
