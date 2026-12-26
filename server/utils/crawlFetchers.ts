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
import { readBoundedBody } from './boundedBody';
import { CHALLENGE_READ_BYTES, isBotProtectionAnswer } from './botProtection';

export interface FetchResult {
  content: string | null;
  status: 'success' | 'not_found' | 'error';
  /** The HTTP status when the server answered but could not serve the file (5xx, 429). */
  httpStatus?: number;
  /** The body went past our size limit. For a sitemap that means it breaks the protocol's 50 MB cap. */
  truncated?: boolean;
  /** Only from fetchTextResource. */
  contentType?: string;
  /**
   * A firewall or bot protection answered in place of the site, so we do not
   * know if the file exists. The caller decides what to do with it.
   */
  botProtection?: true;
}

/**
 * Budget per attempt. This covers two DNS lookups, IP-safety validation, a
 * TLS handshake and any redirect hops before a byte of the file arrives, so
 * the old 3s left almost nothing for the server itself.
 */
const FETCH_TIMEOUT_MS = 8000;

/**
 * Budget per attempt for the whole call, body included. The header timeout
 * above stops counting once headers arrive, so without this a slow-drip body
 * could hold the request open indefinitely.
 */
const BODY_DEADLINE_MS = 15_000;

/** Google reads the first 500 KiB of a robots.txt and ignores the rest, so we read the same part. */
const ROBOTS_MAX_BYTES = 500 * 1024;

/** The sitemap protocol's own limit (sitemaps.org): any valid sitemap fits. */
const SITEMAP_MAX_BYTES = 50 * 1024 * 1024;

/**
 * Larger sitemaps are read but not kept: the host cache has 100 slots and no
 * byte budget, and 100 large sitemaps would not fit in the 900 MB process.
 */
const SITEMAP_CACHE_MAX_CHARS = 2 * 1024 * 1024;

/** Attempts per resource: the first, plus one retry on a transient failure. */
const MAX_ATTEMPTS = 2;

/**
 * Fetch a text resource, retrying once if the attempt fails outright.
 * A non-OK HTTP status is an answer and is never retried. The body is read
 * up to `maxBytes`; anything past that is dropped.
 */
export async function fetchTextResource(url: string, maxBytes: number): Promise<FetchResult> {
  let lastError: unknown = null;
  let unavailableStatus: number | undefined;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const deadline = Date.now() + BODY_DEADLINE_MS;
      const response = await fetchWithTimeout(url, {}, FETCH_TIMEOUT_MS);
      // A server error or a rate limit is not "there is no such file": the
      // server did not answer the question. Crawlers read a 5xx on robots.txt
      // as a full disallow (RFC 9309), so it must not score as an open site.
      if (response.status >= 500 || response.status === 429) {
        unavailableStatus = response.status;
        continue;
      }
      const { status, headers } = response;
      if (!response.ok) {
        const refusal = await readBoundedBody(response, CHALLENGE_READ_BYTES, deadline).catch(
          () => ({ body: '' }),
        );
        return {
          content: null,
          status: 'not_found',
          ...(isBotProtectionAnswer({ status, headers, body: refusal.body })
            ? { httpStatus: status, botProtection: true as const }
            : {}),
        };
      }
      const { body, truncated } = await readBoundedBody(response, maxBytes, deadline);
      if (truncated) console.warn(`Read only the first ${maxBytes} bytes of ${url}`);
      const contentType = headers.get('content-type') ?? '';
      return {
        content: body,
        status: 'success',
        truncated,
        contentType,
        ...(isBotProtectionAnswer({ status, headers, body })
          ? { botProtection: true as const }
          : {}),
      };
    } catch (error) {
      lastError = error;
    }
  }

  if (unavailableStatus !== undefined) {
    console.warn(`${url} answered HTTP ${unavailableStatus} on ${MAX_ATTEMPTS} attempts`);
    return { content: null, status: 'error', httpStatus: unavailableStatus };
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

  const fetched = await fetchTextResource(robotsUrl, ROBOTS_MAX_BYTES);
  if (fetched.botProtection) {
    console.warn(`Bot protection answered for ${robotsUrl}`);
    return { content: null, status: 'error', botProtection: true };
  }
  // Past 500 KiB we keep what Google keeps, minus the cut line: a partial
  // `Disallow: /tmp/` could otherwise read as `Disallow: /`.
  // With no line break at all there is no whole line to keep, and an empty
  // file would read as allow-all, so say we could not check it.
  const cut = fetched.content?.lastIndexOf('\n') ?? -1;
  const result: FetchResult = !fetched.truncated
    ? { content: fetched.content, status: fetched.status, httpStatus: fetched.httpStatus }
    : cut >= 0
      ? { content: fetched.content!.slice(0, cut + 1), status: 'success' }
      : { content: null, status: 'error' };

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

  const fetched = await fetchTextResource(sitemapUrl, SITEMAP_MAX_BYTES);
  // Over 50 MB breaks the protocol and a cut-off XML file can't be judged, so
  // report it as its own case rather than "malformed", and don't cache it.
  if (fetched.truncated) return { content: null, status: 'error', truncated: true };
  const result: FetchResult = { content: fetched.content, status: fetched.status };

  const small = (result.content?.length ?? 0) <= SITEMAP_CACHE_MAX_CHARS;
  if (result.status !== 'error' && small) {
    hostCache.set(hostname, cacheKey, result.content, result.status);
  }
  return result;
}
