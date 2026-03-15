/**
 * crawlFetchers.ts
 *
 * Canonical fetch + cache layer for host-level crawl resources.
 * Both analysisService and crawlabilityAnalysis delegate all
 * network/cache I/O here; each service owns only its own result-shaping.
 */

import { hostCache } from './hostCache';
import { fetchWithTimeout } from './fetchWithTimeout';

export interface FetchResult {
  content: string | null;
  status: 'success' | 'not_found' | 'error';
}

/**
 * Fetch (or return cached) robots.txt content for a host.
 * Cache key: hostname × 'robots.txt'
 */
export async function fetchRobotsTxt(hostname: string, baseUrl: string): Promise<FetchResult> {
  // Check cache first
  const cached = hostCache.get(hostname, 'robots.txt');
  if (cached) {
    console.log(`Using cached robots.txt for ${hostname}`);
    return { content: cached.content, status: cached.status };
  }

  try {
    const robotsUrl = new URL('/robots.txt', baseUrl).toString();
    const response = await fetchWithTimeout(robotsUrl, {}, 3000);

    if (!response.ok) {
      hostCache.set(hostname, 'robots.txt', null, 'not_found');
      return { content: null, status: 'not_found' };
    }

    const content = await response.text();
    hostCache.set(hostname, 'robots.txt', content, 'success');
    return { content, status: 'success' };
  } catch (error) {
    console.error(`Error fetching robots.txt for ${hostname}:`, error);
    hostCache.set(hostname, 'robots.txt', null, 'error');
    return { content: null, status: 'error' };
  }
}

/**
 * Fetch (or return cached) sitemap content for a fully-resolved sitemap URL.
 * Cache key: hostname × `sitemap:<sitemapUrl>` (supports non-default locations).
 */
export async function fetchSitemap(hostname: string, sitemapUrl: string): Promise<FetchResult> {
  const cacheKey = `sitemap:${sitemapUrl}`;

  // Check cache first
  const cached = hostCache.get(hostname, cacheKey);
  if (cached) {
    console.log(`Using cached sitemap for ${sitemapUrl}`);
    return { content: cached.content, status: cached.status };
  }

  try {
    const response = await fetchWithTimeout(sitemapUrl, {}, 3000);

    if (!response.ok) {
      hostCache.set(hostname, cacheKey, null, 'not_found');
      return { content: null, status: 'not_found' };
    }

    const content = await response.text();
    hostCache.set(hostname, cacheKey, content, 'success');
    return { content, status: 'success' };
  } catch (error) {
    console.error(`Error fetching sitemap ${sitemapUrl}:`, error);
    hostCache.set(hostname, cacheKey, null, 'error');
    return { content: null, status: 'error' };
  }
}
