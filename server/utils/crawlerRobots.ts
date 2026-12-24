/**
 * What a site's robots.txt lets our own site crawler do.
 *
 * robots-parser cuts a name at its first `/` before it looks for a group, so
 * the full User-Agent header ("Mozilla/5.0 (compatible; GenReadyBot ...")
 * reads as "mozilla" and never finds a group for GenReadyBot. Always ask with
 * the short names in ROBOTS_TOKENS. A name without its own group gets the
 * rules for `*`.
 */
import robotsParser from 'robots-parser';
import { ROBOTS_TOKENS } from './crawlerIdentity';

/** Shown to the user as the reason a site scan did not run. */
export const ROBOTS_BLOCKED_MESSAGE = `This site does not allow ${ROBOTS_TOKENS[0]} in its robots.txt, so we did not scan it. If this is your site, add these two lines to robots.txt and scan again: "User-agent: ${ROBOTS_TOKENS[0]}" and "Allow: /".`;

export interface CrawlerRobots {
  /** True when every one of our names may read the page. */
  isAllowed(url: string): boolean;
  /** The largest delay any of our names gets, in seconds. 0 for none. */
  crawlDelaySeconds: number;
}

/** `robotsTxt` is null when the file is missing or could not be read: then all is allowed. */
export function crawlerRobots(
  hostname: string,
  robotsTxt: string | null,
  tokens: readonly string[] = ROBOTS_TOKENS,
): CrawlerRobots {
  const base = `https://${hostname}`;
  const robots = robotsParser(`${base}/robots.txt`, robotsTxt ?? '');

  return {
    isAllowed(url) {
      const { hostname: host, pathname, search } = new URL(url);
      if (host !== hostname && host !== `www.${hostname}`) return true;
      // robots-parser has no answer for www or http when the file came from
      // the bare https host, which is the only file we read.
      const own = `${base}${pathname}${search}`;
      return tokens.every((token) => robots.isAllowed(own, token) !== false);
    },
    crawlDelaySeconds: Math.max(0, ...tokens.map((token) => robots.getCrawlDelay(token) ?? 0)),
  };
}

const FILTER_BUDGET_MS = 10_000;
const YIELD_EVERY_MS = 50;

/**
 * The entries our crawler may read. A sitemap can list 20,000 pages and a
 * robots.txt thousands of rules, so this gives the event loop regular turns
 * and stops at a time limit. Pages it did not get to are left out: we read
 * only pages we have checked.
 */
export async function filterAllowed<T extends { url: string }>(
  entries: readonly T[],
  robots: CrawlerRobots,
  budgetMs: number = FILTER_BUDGET_MS,
): Promise<T[]> {
  const deadline = Date.now() + budgetMs;
  const allowed: T[] = [];
  let turnStart = Date.now();
  for (const entry of entries) {
    const now = Date.now();
    if (now >= deadline) {
      console.warn(
        `[robots] stopped after ${budgetMs} ms, some of ${entries.length} pages left out`,
      );
      break;
    }
    if (now - turnStart >= YIELD_EVERY_MS) {
      await new Promise((resolve) => setImmediate(resolve));
      turnStart = Date.now();
    }
    if (robots.isAllowed(entry.url)) allowed.push(entry);
  }
  return allowed;
}
