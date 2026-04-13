// Pure URL-filter helpers used by the curation table.
// Exposed as a module so they can be unit-tested without React.

export type ExtCategory = 'pdf' | 'image' | 'archive' | 'feed' | 'media' | 'doc';

const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'ico', 'avif']);
const ARCHIVE_EXTS = new Set(['zip', 'tar', 'gz', 'rar', '7z']);
const FEED_EXTS = new Set(['xml', 'rss', 'atom']);
const MEDIA_EXTS = new Set(['mp3', 'mp4', 'wav', 'avi', 'mov', 'webm', 'ogg']);
const DOC_EXTS = new Set(['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'csv']);

export const EXT_CATEGORY_LABELS: Record<ExtCategory, string> = {
  pdf: 'PDFs',
  image: 'Images',
  archive: 'Archives',
  feed: 'Feeds / XML',
  media: 'Audio / video',
  doc: 'Office docs',
};

export function extractFirstSegment(urlStr: string): string | null {
  try {
    const u = new URL(urlStr);
    const parts = u.pathname.split('/').filter((p) => p.length > 0);
    if (parts.length === 0) return null;
    return parts[0];
  } catch {
    return null;
  }
}

export function extractExtCategory(urlStr: string): ExtCategory | null {
  try {
    const u = new URL(urlStr);
    const match = u.pathname.match(/\.([a-z0-9]+)$/i);
    if (!match) return null;
    const ext = match[1].toLowerCase();
    if (ext === 'pdf') return 'pdf';
    if (IMAGE_EXTS.has(ext)) return 'image';
    if (ARCHIVE_EXTS.has(ext)) return 'archive';
    if (FEED_EXTS.has(ext)) return 'feed';
    if (MEDIA_EXTS.has(ext)) return 'media';
    if (DOC_EXTS.has(ext)) return 'doc';
    return null;
  } catch {
    return null;
  }
}

// Convert a glob pattern to a case-insensitive, fully-anchored RegExp.
// Supported: `*` (any chars), `?` (one char). Other regex specials are escaped.
// The returned regex is intended to be tested against a URL's pathname +
// search (e.g. "/tag/foo?bar=baz"), not the full URL with scheme and host.
// Returns null if the pattern is empty.
export function globToRegex(glob: string): RegExp | null {
  const trimmed = glob.trim();
  if (!trimmed) return null;
  const escaped = trimmed.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  const withWildcards = escaped.replace(/\*/g, '.*').replace(/\?/g, '.');
  try {
    return new RegExp(`^${withWildcards}$`, 'i');
  } catch {
    return null;
  }
}

// Extract the pathname+search from a URL string, falling back to the raw
// input if it doesn't parse as a URL.
export function pathAndQuery(urlStr: string): string {
  try {
    const u = new URL(urlStr);
    return u.pathname + u.search;
  } catch {
    return urlStr;
  }
}

export function globMatchesUrl(url: string, regex: RegExp): boolean {
  return regex.test(pathAndQuery(url));
}

export interface SegmentCount {
  segment: string;
  count: number;
}

// Count first-path-segment occurrences across a URL list. Useful for the
// segment-chip exclusion UI.
export function detectSegments(urls: string[], limit = 12): SegmentCount[] {
  const counts = new Map<string, number>();
  for (const url of urls) {
    const seg = extractFirstSegment(url);
    if (!seg) continue;
    counts.set(seg, (counts.get(seg) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([segment, count]) => ({ segment, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
}

export interface ExtCategoryCount {
  category: ExtCategory;
  count: number;
}

export function detectExtCategories(urls: string[]): ExtCategoryCount[] {
  const counts = new Map<ExtCategory, number>();
  for (const url of urls) {
    const cat = extractExtCategory(url);
    if (!cat) continue;
    counts.set(cat, (counts.get(cat) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => b.count - a.count);
}

export function urlHasFirstSegment(url: string, segment: string): boolean {
  return extractFirstSegment(url) === segment;
}

export function urlMatchesAnyGlob(url: string, regexes: RegExp[]): boolean {
  const target = pathAndQuery(url);
  for (const re of regexes) {
    if (re.test(target)) return true;
  }
  return false;
}
