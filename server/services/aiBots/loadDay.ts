import { ESTIMATE_SHARE, PAGE_ROWS_PER_DAY, botById, type Outcome } from '@shared/aiBots';
import { classify, type CfRow, type Visit } from './classify';
import type { IpLists } from './ipLists';

export interface DayTotals {
  bot: string;
  read: number;
  refusedCloudflare: number;
  refusedServer: number;
  refusedStatus: number | null;
  notFound: number;
  serverError: number;
  unconfirmed: number;
}

export interface DayPage {
  bot: string;
  path: string;
  status: number;
  outcome: Outcome;
  visits: number;
}

export interface DayResult {
  totals: DayTotals[];
  pages: DayPage[];
  estimated: boolean;
}

/** The rows of Cloudflare for one window of time. */
export type QueryWindow = (from: Date, to: Date) => Promise<CfRow[]>;

const HOUR_MS = 3_600_000;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

interface Loaded {
  rows: CfRow[];
  /** A window of one hour was still full: rows are missing. */
  fullHour: boolean;
}

/**
 * The rows of a window. A full window (as many rows as the limit) may have lost rows, so its
 * rows are thrown away and its two halves load instead. Boundaries stay on whole hours. A
 * window of one hour cannot split: its rows stay and the day is an estimate.
 */
async function loadWindow(
  query: QueryWindow,
  from: Date,
  to: Date,
  limit: number,
): Promise<Loaded> {
  const rows = await query(from, to);
  if (rows.length < limit) return { rows, fullHour: false };
  const hours = Math.round((to.getTime() - from.getTime()) / HOUR_MS);
  if (hours <= 1) return { rows, fullHour: true };
  const mid = new Date(from.getTime() + Math.floor(hours / 2) * HOUR_MS);
  const first = await loadWindow(query, from, mid, limit);
  const second = await loadWindow(query, mid, to, limit);
  return { rows: [...first.rows, ...second.rows], fullHour: first.fullHour || second.fullHour };
}

/** Code unit order: the same on every host, unlike localeCompare. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function emptyTotals(bot: string): DayTotals {
  return {
    bot,
    read: 0,
    refusedCloudflare: 0,
    refusedServer: 0,
    refusedStatus: null,
    notFound: 0,
    serverError: 0,
    unconfirmed: 0,
  };
}

function addVisit(totals: DayTotals, visit: Visit): void {
  if (visit.kind === 'unconfirmed') {
    totals.unconfirmed += visit.count;
    return;
  }
  switch (visit.outcome) {
    case 'read':
      totals.read += visit.count;
      break;
    case 'refused':
      if (visit.refusedBy === 'cloudflare') totals.refusedCloudflare += visit.count;
      else totals.refusedServer += visit.count;
      break;
    case 'not_found':
      totals.notFound += visit.count;
      break;
    case 'server_error':
      totals.serverError += visit.count;
      break;
  }
}

/** The refused status with the most visits. The lower status wins a tie. */
function topStatus(byStatus: Map<number, number>): number | null {
  let best: number | null = null;
  let bestVisits = 0;
  for (const [status, visits] of byStatus) {
    if (visits > bestVisits || (visits === bestVisits && best !== null && status < best)) {
      best = status;
      bestVisits = visits;
    }
  }
  return best;
}

/**
 * One UTC day of bot visits to a site: totals per bot and the pages that the bots visited.
 * A query error passes through: the retry policy belongs to the caller.
 */
export async function loadDay(
  day: string,
  query: QueryWindow,
  limit: number,
  lists: IpLists,
): Promise<DayResult> {
  const start = DAY_PATTERN.test(day) ? Date.parse(`${day}T00:00:00Z`) : NaN;
  if (Number.isNaN(start)) throw new Error('day must be a UTC date, YYYY-MM-DD');
  const { rows, fullHour } = await loadWindow(
    query,
    new Date(start),
    new Date(start + 24 * HOUR_MS),
    limit,
  );

  const totals = new Map<string, DayTotals>();
  const refused = new Map<string, Map<number, number>>();
  const pages = new Map<string, DayPage>();
  let visitsAll = 0;
  let visitsSampled = 0;

  for (const row of rows) {
    const visit = classify(row, lists);
    if (!visit) continue;
    visitsAll += visit.count;
    if (row.sampleInterval > 1) visitsSampled += visit.count;

    let t = totals.get(visit.bot);
    if (!t) totals.set(visit.bot, (t = emptyTotals(visit.bot)));
    addVisit(t, visit);
    if (visit.kind === 'unconfirmed') continue;

    if (visit.outcome === 'refused') {
      const byStatus = refused.get(visit.bot) ?? new Map<number, number>();
      byStatus.set(visit.status, (byStatus.get(visit.status) ?? 0) + visit.count);
      refused.set(visit.bot, byStatus);
    }
    // The search engines have totals only: their pages are no part of this feature.
    if (botById(visit.bot)?.group === 'engines') continue;
    const key = `${visit.bot}\u0000${visit.path}\u0000${visit.status}\u0000${visit.outcome}`;
    const page = pages.get(key);
    if (page) page.visits += visit.count;
    else {
      pages.set(key, {
        bot: visit.bot,
        path: visit.path,
        status: visit.status,
        outcome: visit.outcome,
        visits: visit.count,
      });
    }
  }

  for (const [bot, byStatus] of refused) {
    const t = totals.get(bot);
    if (t) t.refusedStatus = topStatus(byStatus);
  }

  const topPages = [...pages.values()]
    .sort(
      (a, b) =>
        b.visits - a.visits ||
        compareText(a.bot, b.bot) ||
        compareText(a.path, b.path) ||
        a.status - b.status,
    )
    .slice(0, PAGE_ROWS_PER_DAY);

  return {
    totals: [...totals.values()].sort((a, b) => compareText(a.bot, b.bot)),
    pages: topPages,
    estimated: fullHour || (visitsAll > 0 && visitsSampled / visitsAll > ESTIMATE_SHARE),
  };
}
