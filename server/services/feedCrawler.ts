import { XMLParser } from 'fast-xml-parser';
import { loadHtml } from '../utils/htmlDepth';
import { filterAllowed, type CrawlerRobots } from '../utils/crawlerRobots';
import { fetchPageText } from './siteAnalysis/fetchPageText';

// Ordered list of common locations sites publish feeds at. We try the
// discovery-via-homepage-link path first in parallel — if the site links to
// a canonical feed URL we prefer that. Otherwise we try these fallbacks.
const COMMON_FEED_PATHS: readonly string[] = [
  '/feed',
  '/feed/',
  '/feed.xml',
  '/rss',
  '/rss/',
  '/rss.xml',
  '/atom.xml',
  '/feed/atom',
  '/feed/atom/',
  '/blog/feed',
  '/blog/feed/',
  '/blog/rss',
  '/news/feed',
  '/news/rss',
];

const FETCH_TIMEOUT_MS = 5000;
const MAX_FEEDS_TO_FETCH = 12;
/** Feed links read from the homepage. Real pages have a few. */
const MAX_FEED_LINKS = 50;

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  trimValues: true,
  allowBooleanAttributes: true,
});

export interface FeedCrawlResult {
  /** Same-origin URLs discovered via RSS / Atom feeds — very high confidence blog posts. */
  urls: Set<string>;
  /** Feeds that successfully returned parseable entries. */
  feedsFound: string[];
}

export async function crawlFeeds(
  hostname: string,
  homepageHtml: string | undefined,
  robots: CrawlerRobots,
): Promise<FeedCrawlResult> {
  const base = `https://${hostname}`;
  const candidates = new Set<string>();

  // Discovery via homepage <link rel="alternate" type="application/rss+xml" href="..."> tags.
  if (homepageHtml) {
    try {
      const $ = loadHtml(homepageHtml);
      $('link[rel="alternate"]').each((_, el) => {
        if (candidates.size >= MAX_FEED_LINKS) return false;
        const type = ($(el).attr('type') ?? '').toLowerCase();
        const href = $(el).attr('href');
        if (!href) return;
        if (!/application\/(rss|atom)\+xml|text\/xml|application\/xml/.test(type)) return;
        try {
          candidates.add(new URL(href, base).toString());
        } catch {
          /* ignore malformed href */
        }
      });
    } catch {
      /* ignore cheerio failure */
    }
  }

  for (const p of COMMON_FEED_PATHS) candidates.add(base + p);

  const toTry = await filterAllowed(
    Array.from(candidates, (url) => ({ url })),
    robots,
    { limit: MAX_FEEDS_TO_FETCH },
  );

  const urls = new Set<string>();
  const feedsFound: string[] = [];

  await Promise.all(
    toTry.map(async ({ url: u }) => {
      try {
        const page = await fetchPageText(u, FETCH_TIMEOUT_MS);
        if (!page) return;
        const { text } = page;
        if (!looksLikeFeed(text)) return;
        const extracted = extractUrlsFromFeed(text);
        if (extracted.length === 0) return;
        feedsFound.push(u);
        for (const link of extracted) {
          if (belongsToHost(link, hostname)) urls.add(link);
        }
      } catch {
        /* ignore — many candidates legitimately don't exist */
      }
    }),
  );

  return { urls, feedsFound };
}

function looksLikeFeed(text: string): boolean {
  const head = text.slice(0, 512);
  return /<rss\b|<feed\b|<rdf:RDF\b/i.test(head);
}

function extractUrlsFromFeed(xml: string): string[] {
  try {
    const parsed = parser.parse(xml);
    const urls: string[] = [];

    // RSS 2.0: <rss><channel><item><link>...</link></item></channel></rss>
    const rssItems = normalizeArray(parsed?.rss?.channel?.item);
    for (const item of rssItems) {
      const link = pickRssItemLink(item);
      if (link) urls.push(link);
    }

    // RSS 1.0 / RDF: <rdf:RDF><item rdf:about="...">
    const rdfItems = normalizeArray(parsed?.['rdf:RDF']?.item);
    for (const item of rdfItems) {
      const about = (item as Record<string, unknown>)?.['rdf:about'];
      if (typeof about === 'string') urls.push(about);
      const link = (item as Record<string, unknown>)?.link;
      if (typeof link === 'string') urls.push(link);
    }

    // Atom: <feed><entry><link href="..." rel="alternate"/></entry></feed>
    const atomEntries = normalizeArray(parsed?.feed?.entry);
    for (const entry of atomEntries) {
      const links = normalizeArray((entry as Record<string, unknown>)?.link);
      let alternateHref: string | null = null;
      for (const l of links) {
        if (typeof l === 'string') {
          alternateHref = l;
          break;
        }
        if (l && typeof l === 'object') {
          const obj = l as Record<string, unknown>;
          const href = typeof obj.href === 'string' ? obj.href : null;
          const rel = typeof obj.rel === 'string' ? obj.rel : null;
          if (href && (!rel || rel === 'alternate')) {
            alternateHref = href;
            break;
          }
        }
      }
      if (alternateHref) urls.push(alternateHref);
    }

    return urls;
  } catch {
    return [];
  }
}

function pickRssItemLink(item: unknown): string | null {
  if (!item || typeof item !== 'object') return null;
  const obj = item as Record<string, unknown>;
  if (typeof obj.link === 'string') return obj.link;
  // Some feeds nest link under the text value
  if (obj.link && typeof obj.link === 'object') {
    const maybe = (obj.link as Record<string, unknown>)['#text'];
    if (typeof maybe === 'string') return maybe;
  }
  if (typeof obj.guid === 'string' && /^https?:\/\//i.test(obj.guid)) return obj.guid;
  if (obj.guid && typeof obj.guid === 'object') {
    const g = obj.guid as Record<string, unknown>;
    const text = g['#text'];
    if (typeof text === 'string' && /^https?:\/\//i.test(text)) return text;
  }
  return null;
}

function normalizeArray(maybe: unknown): unknown[] {
  if (!maybe) return [];
  return Array.isArray(maybe) ? maybe : [maybe];
}

function belongsToHost(url: string, hostname: string): boolean {
  try {
    const u = new URL(url);
    const h = u.hostname.toLowerCase();
    const target = hostname.toLowerCase();
    return h === target || h === `www.${target}` || `www.${h}` === target;
  } catch {
    return false;
  }
}
