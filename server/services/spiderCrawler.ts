import * as cheerio from 'cheerio';
import robotsParser from 'robots-parser';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import { fetchRobotsTxt } from '../utils/crawlFetchers';
import { classifyByHtml, classifyByUrlPattern, type PageType } from './pageTypeDetector';
import {
  normalizeUrl,
  isBinaryAsset,
  isSameDomain,
} from './spiderUrlUtils';

const USER_AGENT = 'GenerativeReadiness/1.0';
const DEFAULT_MAX_DEPTH = 3;
const DEFAULT_MAX_PAGES = 500;
const DEFAULT_WALL_CLOCK_MS = 90_000;
const DEFAULT_FETCH_TIMEOUT_MS = 4_000;
const DEFAULT_CONCURRENCY = 8;

export interface SpiderResult {
  url: string;
  pageType: PageType;
}

export interface SpiderOptions {
  hostname: string;
  maxDepth?: number;
  maxPages?: number;
  wallClockMs?: number;
  fetchTimeoutMs?: number;
  concurrency?: number;
}

interface QueueItem {
  url: string;
  depth: number;
}

export async function runSpiderCrawl(options: SpiderOptions): Promise<SpiderResult[]> {
  const {
    hostname,
    maxDepth = DEFAULT_MAX_DEPTH,
    maxPages = DEFAULT_MAX_PAGES,
    wallClockMs = DEFAULT_WALL_CLOCK_MS,
    fetchTimeoutMs = DEFAULT_FETCH_TIMEOUT_MS,
    concurrency = DEFAULT_CONCURRENCY,
  } = options;

  const deadline = Date.now() + wallClockMs;
  const base = `https://${hostname}`;

  const robotsRes = await fetchRobotsTxt(hostname, base);
  const robots = robotsParser(`${base}/robots.txt`, robotsRes.content ?? '');

  const visited = new Set<string>();
  const results: SpiderResult[] = [];
  const queue: QueueItem[] = [{ url: `${base}/`, depth: 0 }];

  async function processOne(item: QueueItem): Promise<QueueItem[]> {
    const { url, depth } = item;
    if (visited.has(url)) return [];
    visited.add(url);

    if (results.length >= maxPages) return [];
    if (Date.now() >= deadline) return [];

    try {
      if (robots.isAllowed(url, USER_AGENT) === false) return [];
    } catch {
      /* parser error — treat as allowed */
    }

    let html: string;
    let contentType = '';
    try {
      const resp = await fetchWithTimeout(url, {}, fetchTimeoutMs);
      if (!resp.ok) return [];
      contentType = resp.headers.get('content-type') ?? '';
      if (!contentType.toLowerCase().includes('text/html')) return [];
      html = await resp.text();
    } catch {
      return [];
    }

    if (results.length >= maxPages) return [];

    const pageType = classifyByHtml(html, url, hostname);
    results.push({ url, pageType });

    if (depth >= maxDepth) return [];

    const $ = cheerio.load(html);
    const nextItems: QueueItem[] = [];
    $('a[href]').each((_, el) => {
      const href = $(el).attr('href');
      if (!href) return;
      const normalized = normalizeUrl(href, url);
      if (!normalized) return;
      if (!isSameDomain(normalized, hostname)) return;
      if (isBinaryAsset(normalized)) return;
      if (visited.has(normalized)) return;
      nextItems.push({ url: normalized, depth: depth + 1 });
    });
    return nextItems;
  }

  while (queue.length > 0 && results.length < maxPages && Date.now() < deadline) {
    const batch: QueueItem[] = [];
    while (batch.length < concurrency && queue.length > 0) {
      const next = queue.shift()!;
      if (!visited.has(next.url)) batch.push(next);
    }
    if (batch.length === 0) continue;

    const settled = await Promise.all(batch.map(processOne));
    for (const children of settled) {
      for (const child of children) {
        if (!visited.has(child.url) && queue.length + results.length < maxPages * 2) {
          queue.push(child);
        }
      }
    }
  }

  return results;
}

export function classifyUrlsByPattern(urls: string[], hostname: string): SpiderResult[] {
  return urls.map((url) => ({
    url,
    pageType: classifyByUrlPattern(url, hostname),
  }));
}
