import { XMLParser } from 'fast-xml-parser';

export interface SitemapParseResult {
  isIndex: boolean;
  urls: string[];
  sitemapUrls: string[];
}

const parser = new XMLParser({
  ignoreAttributes: true,
  trimValues: true,
  allowBooleanAttributes: true,
});

export function isSitemapIndex(xml: string): boolean {
  return /<sitemapindex[\s>]/i.test(xml);
}

export function extractSitemapUrls(xml: string): SitemapParseResult {
  try {
    const parsed = parser.parse(xml);
    const isIndex = isSitemapIndex(xml);

    if (isIndex) {
      const sitemaps = normalizeArray(parsed?.sitemapindex?.sitemap);
      const sitemapUrls = sitemaps
        .map((s) => extractLoc(s))
        .filter((u): u is string => !!u);
      return { isIndex: true, urls: [], sitemapUrls };
    }

    const urlEntries = normalizeArray(parsed?.urlset?.url);
    const rawUrls = urlEntries
      .map((u) => extractLoc(u))
      .filter((u): u is string => !!u);

    const seen = new Set<string>();
    const urls: string[] = [];
    for (const u of rawUrls) {
      const normalized = u.replace(/\/$/, '');
      if (!seen.has(normalized)) {
        seen.add(normalized);
        urls.push(u);
      }
    }
    return { isIndex: false, urls, sitemapUrls: [] };
  } catch {
    return { isIndex: false, urls: [], sitemapUrls: [] };
  }
}

function normalizeArray(maybe: unknown): unknown[] {
  if (!maybe) return [];
  if (Array.isArray(maybe)) return maybe;
  return [maybe];
}

function extractLoc(entry: unknown): string | null {
  if (!entry) return null;
  if (typeof entry === 'string') return entry;
  if (
    typeof entry === 'object' &&
    'loc' in entry &&
    typeof (entry as Record<string, unknown>).loc === 'string'
  ) {
    return (entry as Record<string, string>).loc;
  }
  return null;
}
