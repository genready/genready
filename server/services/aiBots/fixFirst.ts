/** The list "Fix these first": the pages that bots visit, joined with what GenReady knows. */
import { AI_BOT_CATALOG, MAX_FIX_PAGES, MAX_UNSCANNED_PAGES } from '@shared/aiBots';
import type { AiBotPage, AiBotProblem } from '@shared/aiBotTypes';
import { loadPageFindings, pageKey, scannedPageKeys } from '../findings/pageFindings';
import { sumPageRows, type PageSum, type PageSumQuery } from './pageSums';

/** Google and Bing have no part in the list: their visits would hide the other bots. */
const PAGE_BOTS = AI_BOT_CATALOG.filter((b) => b.group !== 'engines').map((b) => b.id);
/** The pages with the most visits that are checked for a scan. */
const SCAN_CHECKS = 50;

interface PageVisits {
  key: string;
  url: string;
  visits: number;
  bots: Set<string>;
  onlyRefused: boolean;
  /** Visits by status, for "not found" and "server error". */
  errors: Map<number, number>;
}

/** One entry for each page, most visits first. Its URL is the form with the most visits. */
function mergePages(hostname: string, sums: PageSum[]): PageVisits[] {
  const pages = new Map<string, PageVisits>();
  for (const { path, status, outcome, visits, bots } of sums) {
    const url = `https://${hostname}${path}`;
    const key = pageKey(url);
    let page = pages.get(key);
    if (!page) {
      page = { key, url, visits: 0, bots: new Set(), onlyRefused: true, errors: new Map() };
      pages.set(key, page);
    }
    page.visits += visits;
    for (const bot of bots) page.bots.add(bot);
    if (outcome !== 'refused') page.onlyRefused = false;
    if (outcome === 'not_found' || outcome === 'server_error') {
      page.errors.set(status, (page.errors.get(status) ?? 0) + visits);
    }
  }
  return [...pages.values()].sort((a, b) => b.visits - a.visits);
}

/** The known problem of a page. A page that bots cannot open comes before its issues. */
function problemOf(page: PageVisits, openIssues: number): AiBotProblem | null {
  const [worst] = [...page.errors].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  if (worst) return { kind: 'status', status: worst[0] };
  return openIssues > 0 ? { kind: 'issues', count: openIssues } : null;
}

/**
 * Up to 20 pages: first the ones with a known problem, then at most 5 that GenReady never
 * scanned. Inside each part, most visits first. Clean pages and pages where every visit was
 * refused are not on the list.
 */
export async function loadFixFirst(
  ownerId: string,
  hostname: string,
  query: Omit<PageSumQuery, 'bots'>,
): Promise<AiBotPage[]> {
  const { domainId } = query;
  const sums = await sumPageRows({ ...query, bots: PAGE_BOTS });
  if (sums.length === 0) return [];
  const { byPage } = await loadPageFindings(ownerId, domainId);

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
  for (const page of mergePages(hostname, sums)) {
    if (page.onlyRefused) continue;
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
