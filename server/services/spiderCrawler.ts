import { loadHtml } from '../utils/htmlDepth';
import robotsParser from 'robots-parser';
import { fetchPageText } from './siteAnalysis/fetchPageText';
import { fetchRobotsTxt } from '../utils/crawlFetchers';
import { classifyByHtml, classifyByUrlPattern, type PageType } from './pageTypeDetector';
import { normalizeUrl, isBinaryAsset, isSameDomain } from './spiderUrlUtils';
import { detectSpaShell } from './spaDetection';
import { renderWithBrowser } from './browserRenderer';
import { GENREADY_BOT_USER_AGENT } from '../utils/crawlerIdentity';
import { openTags } from '../workers/analysis/htmlStrip';

const USER_AGENT = GENREADY_BOT_USER_AGENT;
const DEFAULT_MAX_DEPTH = 3;
const DEFAULT_MAX_PAGES = 500;
const DEFAULT_WALL_CLOCK_MS = 90_000;
const DEFAULT_FETCH_TIMEOUT_MS = 4_000;
const DEFAULT_CONCURRENCY = 8;
const MAX_CRAWL_DELAY_SECONDS = 10;
const DEFAULT_BROWSER_RENDER_BUDGET = 10;

export interface SpiderResult {
  url: string;
  pageType: PageType;
}

export interface SpiderOptions {
  hostname: string;
  seedUrls?: string[];
  maxDepth?: number;
  maxPages?: number;
  wallClockMs?: number;
  fetchTimeoutMs?: number;
  concurrency?: number;
  browserRenderBudget?: number;
}

export function hasNofollowMetaRobots(html: string): boolean {
  // Each <meta> tag on its own: one regex across the tag was quadratic (audit run-3).
  const tag = openTags(html, 'meta').find((t) => /\bname\s*=\s*["']robots["']/i.test(t));
  const content = tag?.match(/\bcontent\s*=\s*["']([^"']+)["']/i);
  if (!content) return false;
  return /\b(nofollow|none)\b/i.test(content[1]);
}

export function hasNofollowRel(rel: string | undefined): boolean {
  if (!rel) return false;
  return rel
    .toLowerCase()
    .split(/\s+/)
    .some((token) => token === 'nofollow');
}

interface QueueItem {
  url: string;
  depth: number;
}

export async function runSpiderCrawl(options: SpiderOptions): Promise<SpiderResult[]> {
  const {
    hostname,
    seedUrls = [],
    maxDepth = DEFAULT_MAX_DEPTH,
    maxPages = DEFAULT_MAX_PAGES,
    wallClockMs = DEFAULT_WALL_CLOCK_MS,
    fetchTimeoutMs = DEFAULT_FETCH_TIMEOUT_MS,
    concurrency: requestedConcurrency = DEFAULT_CONCURRENCY,
  } = options;

  const deadline = Date.now() + wallClockMs;
  const base = `https://${hostname}`;
  let browserBudget = options.browserRenderBudget ?? DEFAULT_BROWSER_RENDER_BUDGET;

  const robotsRes = await fetchRobotsTxt(hostname, base);
  const robots = robotsParser(`${base}/robots.txt`, robotsRes.content ?? '');

  let crawlDelayMs = 0;
  try {
    const d = robots.getCrawlDelay?.(USER_AGENT);
    if (typeof d === 'number' && d > 0) {
      crawlDelayMs = Math.min(d, MAX_CRAWL_DELAY_SECONDS) * 1000;
    }
  } catch {
    /* parser may not support; treat as no delay */
  }
  const concurrency = crawlDelayMs > 0 ? 1 : requestedConcurrency;

  const visited = new Set<string>();
  const results: SpiderResult[] = [];
  const queue: QueueItem[] = [{ url: `${base}/`, depth: 0 }];

  for (const seed of seedUrls) {
    const normalized = normalizeUrl(seed, base);
    if (!normalized) continue;
    if (!isSameDomain(normalized, hostname)) continue;
    if (isBinaryAsset(normalized)) continue;
    queue.push({ url: normalized, depth: 0 });
  }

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
      const page = await fetchPageText(url, fetchTimeoutMs, {
        accept: (type) => type.toLowerCase().includes('text/html'),
      });
      if (!page) return [];
      contentType = page.contentType;
      html = page.text;
    } catch {
      return [];
    }

    // If the static response looks like an empty SPA shell and we still have
    // browser budget, re-fetch via headless Chromium to recover crawlable HTML.
    if (browserBudget > 0) {
      const detection = detectSpaShell(html);
      if (detection.likelySpa) {
        browserBudget--;
        try {
          const rendered = await renderWithBrowser(url);
          if (rendered.html && rendered.html.length > 0) {
            html = rendered.html;
          }
        } catch {
          /* fall through with the original html */
        }
      }
    }

    if (results.length >= maxPages) return [];

    const pageType = classifyByHtml(html, url, hostname);
    results.push({ url, pageType });

    if (depth >= maxDepth) return [];
    if (hasNofollowMetaRobots(html)) return [];

    const $ = loadHtml(html);
    const nextItems: QueueItem[] = [];
    $('a[href]').each((_, el) => {
      if (hasNofollowRel($(el).attr('rel'))) return;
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

  async function runSerialWithDelay(items: QueueItem[]): Promise<QueueItem[][]> {
    const out: QueueItem[][] = [];
    for (let i = 0; i < items.length; i++) {
      if (i > 0) await new Promise((r) => setTimeout(r, crawlDelayMs));
      if (Date.now() >= deadline) break;
      out.push(await processOne(items[i]));
    }
    return out;
  }

  while (queue.length > 0 && results.length < maxPages && Date.now() < deadline) {
    const batch: QueueItem[] = [];
    while (batch.length < concurrency && queue.length > 0) {
      const next = queue.shift()!;
      if (!visited.has(next.url)) batch.push(next);
    }
    if (batch.length === 0) continue;

    const settled =
      crawlDelayMs > 0 ? await runSerialWithDelay(batch) : await Promise.all(batch.map(processOne));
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
