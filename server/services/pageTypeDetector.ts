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

  const schemas = $('script[type="application/ld+json"]')
    .map((_, el) => $(el).text())
    .get();

  for (const raw of schemas) {
    try {
      const parsed: unknown = JSON.parse(raw);
      const types = collectSchemaTypes(parsed);
      if (types.some((t) => /^Product(Page)?$/i.test(t))) return 'product';
      if (types.some((t) => /^(Article|NewsArticle|BlogPosting)$/i.test(t))) return 'blog_post';
    } catch {
      // ignore malformed schema JSON
    }
  }

  // An <article> tag is a strong blog signal — BUT don't override strong URL signals
  // like utility, product, or documentation paths.
  if ($('article').length > 0 && urlFallback === 'informational') {
    return 'blog_post';
  }

  return urlFallback;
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
