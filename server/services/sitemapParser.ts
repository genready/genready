import { XMLParser } from 'fast-xml-parser';

export type ChangeFreq = 'always' | 'hourly' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'never';

export interface SitemapEntry {
  url: string;
  lastmod?: string;
  changefreq?: ChangeFreq;
}

export interface SitemapParseResult {
  isIndex: boolean;
  urls: string[];
  entries: SitemapEntry[];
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

const VALID_CHANGEFREQ: ReadonlySet<ChangeFreq> = new Set<ChangeFreq>([
  'always',
  'hourly',
  'daily',
  'weekly',
  'monthly',
  'yearly',
  'never',
]);

/**
 * Most of one sitemap that is parsed: about 20,000 short entries. A full
 * 50 MiB file blocked the shared event loop for seconds (security audit run-3).
 */
export const SITEMAP_PARSE_MAX_CHARS = 2 * 1024 * 1024;

/**
 * The start of a sitemap, cut after the last whole entry that fits and closed
 * again, so the parser still reads it as a sitemap.
 * shortcut: entries past the cut are not read; lift it when sitemap parsing moves to a worker thread.
 */
export function boundedSitemapXml(xml: string, maxChars = SITEMAP_PARSE_MAX_CHARS): string {
  if (xml.length <= maxChars) return xml;
  const [entryEnd, rootEnd] = isSitemapIndex(xml.slice(0, 64 * 1024))
    ? ['</sitemap>', '</sitemapindex>']
    : ['</url>', '</urlset>'];
  const cut = xml.lastIndexOf(entryEnd, maxChars - entryEnd.length);
  return cut < 0 ? xml.slice(0, maxChars) : xml.slice(0, cut + entryEnd.length) + rootEnd;
}

export function extractSitemapUrls(fullXml: string): SitemapParseResult {
  try {
    const xml = boundedSitemapXml(fullXml);
    if (xml.length < fullXml.length) {
      console.warn(
        `[sitemapParser] Sitemap of ${fullXml.length} chars cut to ${xml.length} chars before parsing`,
      );
    }
    const parsed = parser.parse(xml);
    const isIndex = isSitemapIndex(xml);

    if (isIndex) {
      const sitemaps = normalizeArray(parsed?.sitemapindex?.sitemap);
      const sitemapUrls = sitemaps.map((s) => extractLoc(s)).filter((u): u is string => !!u);
      return { isIndex: true, urls: [], entries: [], sitemapUrls };
    }

    const urlEntries = normalizeArray(parsed?.urlset?.url);
    const seen = new Set<string>();
    const urls: string[] = [];
    const entries: SitemapEntry[] = [];
    for (const raw of urlEntries) {
      const loc = extractLoc(raw);
      if (!loc) continue;
      const dedupKey = loc.replace(/\/$/, '');
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);
      urls.push(loc);
      const lastmod = extractField(raw, 'lastmod');
      const changefreqRaw = extractField(raw, 'changefreq')?.toLowerCase();
      const changefreq =
        changefreqRaw && VALID_CHANGEFREQ.has(changefreqRaw as ChangeFreq)
          ? (changefreqRaw as ChangeFreq)
          : undefined;
      entries.push({ url: loc, lastmod: lastmod || undefined, changefreq });
    }
    return { isIndex: false, urls, entries, sitemapUrls: [] };
  } catch {
    return { isIndex: false, urls: [], entries: [], sitemapUrls: [] };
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

function extractField(entry: unknown, key: string): string | null {
  if (!entry || typeof entry !== 'object') return null;
  const val = (entry as Record<string, unknown>)[key];
  if (typeof val === 'string') return val;
  if (typeof val === 'number') return String(val);
  return null;
}
