import { loadHtml } from '../utils/htmlDepth';
import { fetchPageText } from './siteAnalysis/fetchPageText';
import { fetchRobotsTxt } from '../utils/crawlFetchers';
import { classifyByHtml, classifyByUrlPattern, type PageType } from './pageTypeDetector';
import { normalizeUrl, isBinaryAsset, isSameDomain } from './spiderUrlUtils';
import { detectSpaShell } from './spaDetection';
import { renderWithBrowser } from './browserRenderer';
import {
  type CrawlerRobots,
  type Verdict,
  checkHomepage,
  crawlerRobots,
  filterAllowed,
} from '../utils/crawlerRobots';
import { openTags } from '../workers/analysis/htmlStrip';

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
  /** The rules of a discovery that already read robots.txt. The time budget comes with them. */
  robots?: CrawlerRobots;
  /** Told what the rules say about the homepage, and then about the page it redirects to. */
  onHomepageChecked?: (verdict: Verdict) => void;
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

  const robots =
    options.robots ?? crawlerRobots(hostname, (await fetchRobotsTxt(hostname, base)).content);
  const crawlDelayMs = Math.min(robots.crawlDelaySeconds, MAX_CRAWL_DELAY_SECONDS) * 1000;
  // With a delay, pages are read one at a time and `nextRequestAt` spaces them.
  let nextRequestAt = 0;
  const concurrency = crawlDelayMs > 0 ? 1 : requestedConcurrency;

  const visited = new Set<string>();
  const results: SpiderResult[] = [];
  const homepage: QueueItem = { url: `${base}/`, depth: 0 };
  const queue: QueueItem[] = [];

  for (const seed of seedUrls) {
    const normalized = normalizeUrl(seed, base);
    if (!normalized) continue;
    if (!isSameDomain(normalized, hostname)) continue;
    if (isBinaryAsset(normalized)) continue;
    queue.push({ url: normalized, depth: 0 });
  }

  async function mayReadHomepage(url: string): Promise<boolean> {
    const verdict = await checkHomepage(url, robots);
    options.onHomepageChecked?.(verdict);
    return verdict === 'allowed';
  }

  async function processOne(item: QueueItem): Promise<QueueItem[]> {
    const { url, depth } = item;
    if (results.length >= maxPages) return [];
    if (Date.now() >= deadline) return [];

    if (crawlDelayMs > 0) {
      if (nextRequestAt >= deadline) return [];
      const wait = nextRequestAt - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      nextRequestAt = Date.now() + crawlDelayMs;
    }

    let html: string;
    let contentType = '';
    try {
      const page = await fetchPageText(url, fetchTimeoutMs, {
        accept: (type) => type.toLowerCase().includes('text/html'),
      });
      if (!page) return [];
      // A redirect can lead to a page we may not read.
      if (page.url !== url) {
        const mayRead =
          url === homepage.url
            ? await mayReadHomepage(page.url)
            : (await filterAllowed([page], robots)).length > 0;
        if (!mayRead) return [];
      }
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

  // The homepage goes first, so that long lists never use up the time for it.
  let ready = (await mayReadHomepage(homepage.url)) ? [homepage] : [];
  visited.add(homepage.url);

  while (
    (ready.length > 0 || queue.length > 0) &&
    results.length < maxPages &&
    Date.now() < deadline
  ) {
    const batch: QueueItem[] = [];
    while (ready.length + batch.length < concurrency && queue.length > 0) {
      const next = queue.shift()!;
      if (visited.has(next.url)) continue;
      visited.add(next.url);
      batch.push(next);
    }
    const allowed = [...ready, ...(await filterAllowed(batch, robots))];
    ready = [];
    const settled = await Promise.all(allowed.map(processOne));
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
