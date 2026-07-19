import { fetchWithTimeout } from '../../utils/fetchWithTimeout';
import type { LlmsTxtCoverageResult } from '@shared/siteChecks';

const FETCH_TIMEOUT_MS = 6000;
const LIST_CAP = 20;
/** Page types whose absence from llms.txt is worth flagging. */
const TOP_PAGE_TYPES = new Set(['homepage', 'landing', 'product']);

export interface LlmsTxtCoverageInput {
  hostname: string;
  discovered: Array<{ url: string; pageType: string }>;
  fetchText?: (url: string) => Promise<string | null>;
}

async function defaultFetchText(url: string): Promise<string | null> {
  try {
    const resp = await fetchWithTimeout(url, {}, FETCH_TIMEOUT_MS);
    if (!resp.ok) return null;
    const contentType = resp.headers.get('content-type') ?? '';
    // SPA catch-all defense: an HTML 200 for llms.txt is not an llms.txt.
    if (contentType.includes('text/html')) return null;
    return await resp.text();
  } catch {
    return null;
  }
}

/** Normalize for comparison: lowercase host, strip trailing slash and hash. */
function normalizeUrl(raw: string): string | null {
  try {
    const u = new URL(raw);
    u.hash = '';
    let path = u.pathname;
    if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
    return `${u.protocol}//${u.hostname.toLowerCase()}${path}${u.search}`;
  } catch {
    return null;
  }
}

/** Extract absolute http(s) URLs from markdown links and bare URLs. */
export function extractLlmsTxtUrls(content: string): string[] {
  const out = new Set<string>();
  const mdLinks = Array.from(content.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g));
  for (const m of mdLinks) out.add(m[1]);
  const bare = Array.from(content.matchAll(/(?<![(\]])\bhttps?:\/\/[^\s)\]]+/g));
  for (const m of bare) out.add(m[0]);
  return Array.from(out);
}

export async function computeLlmsTxtCoverage(
  input: LlmsTxtCoverageInput,
): Promise<LlmsTxtCoverageResult> {
  const fetchText = input.fetchText ?? defaultFetchText;
  const base = `https://${input.hostname}`;
  const [content, fullContent] = await Promise.all([
    fetchText(`${base}/llms.txt`),
    fetchText(`${base}/llms-full.txt`),
  ]);

  if (content === null) {
    return {
      status: 'fail',
      present: false,
      fullVariantPresent: fullContent !== null,
      listedCount: 0,
      matchedCount: 0,
      topPagesMissing: [],
      staleEntries: [],
    };
  }

  const listedRaw = extractLlmsTxtUrls(content);

  // Build a map: normalizedUrl -> first raw form seen, deduping on normalized form
  const listedByNormalized = new Map<string, string>();
  const unparseableRaw: string[] = [];
  for (const raw of listedRaw) {
    const n = normalizeUrl(raw);
    if (n === null) {
      unparseableRaw.push(raw);
    } else if (!listedByNormalized.has(n)) {
      listedByNormalized.set(n, raw);
    }
  }

  // Unique normalized URLs + unparseable entries
  const listedCount = listedByNormalized.size + unparseableRaw.length;
  const listedNormalized = new Set(listedByNormalized.keys());

  const discoveredNormalized = new Map<string, { url: string; pageType: string }>();
  for (const d of input.discovered) {
    const n = normalizeUrl(d.url);
    if (n) discoveredNormalized.set(n, d);
  }

  // Count matches and collect stale entries over unique normalized URLs
  let matchedCount = 0;
  const staleEntries: string[] = [];
  for (const [normalized, raw] of Array.from(listedByNormalized.entries())) {
    if (discoveredNormalized.has(normalized)) {
      matchedCount++;
    } else if (staleEntries.length < LIST_CAP) {
      staleEntries.push(raw);
    }
  }
  // Also add unparseable URLs as stale
  for (const raw of unparseableRaw) {
    if (staleEntries.length < LIST_CAP) {
      staleEntries.push(raw);
    }
  }

  const topPagesMissing: string[] = [];
  for (const [n, d] of Array.from(discoveredNormalized.entries())) {
    if (!TOP_PAGE_TYPES.has(d.pageType)) continue;
    if (!listedNormalized.has(n) && topPagesMissing.length < LIST_CAP) {
      topPagesMissing.push(d.url);
    }
  }

  return {
    status: topPagesMissing.length > 0 || staleEntries.length > 0 ? 'warn' : 'pass',
    present: true,
    fullVariantPresent: fullContent !== null,
    listedCount,
    matchedCount,
    topPagesMissing,
    staleEntries,
  };
}
