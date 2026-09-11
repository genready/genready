/**
 * crawlFetchers.ts
 *
 * Canonical fetch + cache layer for host-level crawl resources.
 * Both analysisService and crawlabilityAnalysis delegate all
 * network/cache I/O here; each service owns only its own result-shaping.
 *
 * ── Unknown is not the same as missing ─────────────────────────────────────
 *
 * The three statuses below are load-bearing. `not_found` is the server
 * answering "there is no such file"; `error` is us failing to get an answer.
 * Callers must not collapse the second into the first — telling someone their
 * sitemap does not exist because our request timed out sends them to build a
 * file they already have, and docks their score for it.
 *
 * Two things keep `error` rare:
 *   - a budget that can absorb DNS, TLS and a redirect hop, and
 *   - one retry, because a single dropped connection is not evidence.
 *
 * And one thing keeps it cheap when it happens: an `error` is never cached.
 * Caching it would turn one unlucky moment into every page on that host for
 * the rest of the cache TTL.
 */

import { hostCache } from './hostCache';
import { fetchWithTimeout } from './fetchWithTimeout';

export interface FetchResult {
  content: string | null;
  status: 'success' | 'not_found' | 'error';
}

/**
 * Budget per attempt. This covers two DNS lookups, IP-safety validation, a
 * TLS handshake and any redirect hops before a byte of the file arrives, so
 * the old 3s left almost nothing for the server itself.
 */
const FETCH_TIMEOUT_MS = 8000;

/** Attempts per resource: the first, plus one retry on a transient failure. */
const MAX_ATTEMPTS = 2;

/**
 * Fetch a text resource, retrying once if the attempt fails outright.
 * A non-OK HTTP status is an answer and is never retried.
 */
async function fetchTextResource(url: string): Promise<FetchResult> {
  let lastError: unknown = null;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const response = await fetchWithTimeout(url, {}, FETCH_TIMEOUT_MS);
      if (!response.ok) return { content: null, status: 'not_found' };
      return { content: await response.text(), status: 'success' };
    } catch (error) {
      lastError = error;
    }
  }

  console.error(`Error fetching ${url} after ${MAX_ATTEMPTS} attempts:`, lastError);
  return { content: null, status: 'error' };
}

/**
 * Fetch (or return cached) robots.txt content for a host.
 * Cache key: hostname × 'robots.txt'
 */
export async function fetchRobotsTxt(hostname: string, baseUrl: string): Promise<FetchResult> {
  const cached = hostCache.get(hostname, 'robots.txt');
  if (cached) {
    console.log(`Using cached robots.txt for ${hostname}`);
    return { content: cached.content, status: cached.status };
  }

  let robotsUrl: string;
  try {
    robotsUrl = new URL('/robots.txt', baseUrl).toString();
  } catch (error) {
    console.error(`Invalid base URL for robots.txt (${baseUrl}):`, error);
    return { content: null, status: 'error' };
  }

  const result = await fetchTextResource(robotsUrl);

  // Only cache an answer. See the note at the top of this file.
  if (result.status !== 'error') {
    hostCache.set(hostname, 'robots.txt', result.content, result.status);
  }
  return result;
}

/**
 * Fetch (or return cached) sitemap content for a fully-resolved sitemap URL.
 * Cache key: hostname × `sitemap:<sitemapUrl>` (supports non-default locations).
 */
export async function fetchSitemap(hostname: string, sitemapUrl: string): Promise<FetchResult> {
  const cacheKey = `sitemap:${sitemapUrl}`;

  const cached = hostCache.get(hostname, cacheKey);
  if (cached) {
    console.log(`Using cached sitemap for ${sitemapUrl}`);
    return { content: cached.content, status: cached.status };
  }

  const result = await fetchTextResource(sitemapUrl);

  if (result.status !== 'error') {
    hostCache.set(hostname, cacheKey, result.content, result.status);
  }
  return result;
}
