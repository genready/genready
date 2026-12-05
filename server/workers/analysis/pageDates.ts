/**
 * Publication and update dates a page declares about itself.
 *
 * The trafilatura sidecar returns one date and never an update date, so every
 * report said "Published N days ago with no update date" and Freshness scored
 * 1 even for a Wikipedia article edited last week. The page usually says when
 * it changed: JSON-LD dateModified, or the article:modified_time meta tag.
 */
import * as cheerio from 'cheerio';
import { loadHtml } from '../../utils/htmlDepth';

export interface PageDates {
  published: string | null;
  modified: string | null;
}

const MODIFIED_META = [
  'meta[property="article:modified_time"]',
  'meta[property="og:updated_time"]',
  'meta[itemprop="dateModified"]',
  'meta[name="last-modified"]',
];
const PUBLISHED_META = [
  'meta[property="article:published_time"]',
  'meta[itemprop="datePublished"]',
  'meta[name="publish_date"]',
  'meta[name="publication_date"]',
];

const isDate = (v: unknown): v is string =>
  typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Date.parse(v));

/** Every JSON-LD node on the page, including those inside @graph and arrays. */
function jsonLdNodes($: cheerio.CheerioAPI): Record<string, unknown>[] {
  const nodes: Record<string, unknown>[] = [];
  const visit = (value: unknown) => {
    if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === 'object') {
      const obj = value as Record<string, unknown>;
      nodes.push(obj);
      if (obj['@graph']) visit(obj['@graph']);
    }
  };
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      visit(JSON.parse($(el).text()));
    } catch {
      /* a broken block is the page's problem, not a reason to stop */
    }
  });
  return nodes;
}

function firstMeta($: cheerio.CheerioAPI, selectors: string[]): string | null {
  for (const sel of selectors) {
    const v = $(sel).attr('content');
    if (isDate(v)) return v.trim();
  }
  return null;
}

export function findPageDates(html: string): PageDates {
  if (!html) return { published: null, modified: null };
  const $ = loadHtml(html);
  const nodes = jsonLdNodes($);
  const fromLd = (key: string) => {
    const v = nodes.map((n) => n[key]).find(isDate);
    return v ? v.trim() : null;
  };
  return {
    published: fromLd('datePublished') ?? firstMeta($, PUBLISHED_META),
    modified: fromLd('dateModified') ?? firstMeta($, MODIFIED_META),
  };
}
