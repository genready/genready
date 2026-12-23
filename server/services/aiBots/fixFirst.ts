/** The list "Fix these first": the pages that bots visit, joined with what GenReady knows. */
import { AI_BOT_CATALOG, MAX_FIX_PAGES, MAX_UNSCANNED_PAGES } from '@shared/aiBots';
import type { AiBotPage, AiBotProblem } from '@shared/aiBotTypes';
import { loadPageFindings, pageKey, scannedHost, scannedPageKeys } from '../findings/pageFindings';
import { sumPageRows, type PageSum, type PageSumQuery } from './pageSums';

/** Google and Bing have no part in the list: their visits would hide the other bots. */
const PAGE_BOTS = AI_BOT_CATALOG.filter((b) => b.group !== 'engines').map((b) => b.id);
/**
 * Only the 50 most visited unknown pages are checked for a scan. When all 50 were scanned, an
 * unscanned page with fewer visits is not on the list.
 */
const SCAN_CHECKS = 50;

interface PageError {
  day: string;
  status: number;
  visits: number;
}

interface PageVisits {
  key: string;
  url: string;
  visits: number;
  bots: Set<string>;
  lastReadDay: string | null;
  lastError: PageError | null;
}

function errorOf({ lastErrorDay, errorStatus, errorVisits }: PageSum): PageError | null {
  if (lastErrorDay === null || errorStatus === null) return null;
  return { day: lastErrorDay, status: errorStatus, visits: errorVisits ?? 0 };
}

/**
 * The later error of two forms of a page (/a and /a/). On the same day the one with more visits:
 * the visits are compared, not added, also for the same status.
 */
function laterError(a: PageError | null, b: PageError | null): PageError | null {
  if (!a || !b) return a ?? b;
  if (a.day !== b.day) return a.day > b.day ? a : b;
  return b.visits > a.visits ? b : a;
}

function laterDay(a: string | null, b: string | null): string | null {
  if (a === null || b === null) return a ?? b;
  return a > b ? a : b;
}

/** One entry for each page, most visits first. Its URL is the form with the most visits. */
function mergePages(host: string, sums: PageSum[]): PageVisits[] {
  const pages = new Map<string, PageVisits>();
  for (const sum of sums) {
    const url = `https://${host}${sum.path}`;
    const key = pageKey(url);
    const page = pages.get(key);
    pages.set(key, {
      key,
      url: page?.url ?? url,
      visits: (page?.visits ?? 0) + sum.visits,
      bots: new Set([...(page?.bots ?? []), ...sum.bots]),
      lastReadDay: laterDay(page?.lastReadDay ?? null, sum.lastReadDay),
      lastError: laterError(page?.lastError ?? null, errorOf(sum)),
    });
  }
  return [...pages.values()].sort((a, b) => b.visits - a.visits);
}

/**
 * The known problem of a page. An error comes before open issues, but only while it is current:
 * a read on a later day means that the page works again. A read on the same day does not.
 */
function problemOf(
  { lastError, lastReadDay }: PageVisits,
  openIssues: number,
): AiBotProblem | null {
  const readLater = lastError !== null && lastReadDay !== null && lastReadDay > lastError.day;
  if (lastError && !readLater) return { kind: 'status', status: lastError.status };
  return openIssues > 0 ? { kind: 'issues', count: openIssues } : null;
}

/**
 * Up to 20 pages: first the ones with a known problem, then at most 5 that GenReady never
 * scanned. Inside each part, most visits first. Refused visits do not count: they have their own
 * warning. Clean pages are not on the list. It makes at most 2 queries at once.
 */
export async function loadFixFirst(
  ownerId: string,
  hostname: string,
  query: Omit<PageSumQuery, 'bots'>,
): Promise<AiBotPage[]> {
  const { domainId } = query;
  const sums = await sumPageRows({ ...query, bots: PAGE_BOTS });
  if (sums.length === 0) return [];
  const [{ byPage }, host] = await Promise.all([
    loadPageFindings(ownerId, domainId),
    scannedHost(ownerId, domainId, hostname),
  ]);

  const toPage = (page: PageVisits, problem: AiBotProblem): AiBotPage => {
    const reportId = byPage.get(page.key)?.reportId;
    return {
      url: page.url,
      visits: page.visits,
      bots: PAGE_BOTS.filter((id) => page.bots.has(id)),
      problem,
      ...(reportId ? { reportId } : {}),
    };
  };

  const known: AiBotPage[] = [];
  const unknown: PageVisits[] = [];
  for (const page of mergePages(host, sums)) {
    const problem = problemOf(page, byPage.get(page.key)?.open ?? 0);
    if (problem) known.push(toPage(page, problem));
    else if (!byPage.has(page.key)) unknown.push(page);
  }
  if (known.length >= MAX_FIX_PAGES) return known.slice(0, MAX_FIX_PAGES);

  const candidates = unknown.slice(0, SCAN_CHECKS);
  const scanned = await scannedPageKeys(
    ownerId,
    domainId,
    candidates.map((p) => p.url),
  );
  const unscanned = candidates
    .filter((p) => !scanned.has(p.key))
    .slice(0, MAX_UNSCANNED_PAGES)
    .map((p) => toPage(p, { kind: 'not_scanned' }));
  return [...known, ...unscanned].slice(0, MAX_FIX_PAGES);
}
