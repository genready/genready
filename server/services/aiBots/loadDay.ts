import { ESTIMATE_SHARE, PAGE_ROWS_PER_DAY, botById, type Outcome } from '@shared/aiBots';
import { classify, type CfRow, type Visit } from './classify';
import type { IpLists } from './ipLists';

type ConfirmedVisit = Extract<Visit, { kind: 'confirmed' }>;

export interface DayTotals {
  bot: string;
  read: number;
  refusedCloudflare: number;
  refusedServer: number;
  /**
   * The most frequent refused status of the side (Cloudflare or the server) with more
   * refusals, because the screen names one side and one code together. Cloudflare wins a tie.
   */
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

/** Loads one window and sums its rows. False for a full window, whose rows are thrown away. */
type LoadWindow = (from: Date, to: Date, canSplit: boolean) => Promise<boolean>;

const yieldToOthers = () => new Promise<void>((resolve) => setImmediate(resolve));

/**
 * Loads a window. A full window (as many rows as the limit) may have lost rows, so its two
 * halves load instead. Boundaries stay on whole hours. A window of one hour cannot split: its
 * rows count and the day is an estimate. This function never holds rows, so the memory has
 * the rows of one window at a time.
 */
async function loadWindow(load: LoadWindow, from: Date, to: Date): Promise<void> {
  const hours = Math.round((to.getTime() - from.getTime()) / HOUR_MS);
  const complete = await load(from, to, hours > 1);
  // A window has up to 10,000 rows: let requests run before the next one.
  await yieldToOthers();
  if (complete) return;
  const mid = new Date(from.getTime() + Math.floor(hours / 2) * HOUR_MS);
  await loadWindow(load, from, mid);
  await loadWindow(load, mid, to);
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

type RefusedBy = 'cloudflare' | 'server';

/** The sums of a day. `add` changes them in place: a day can have 100,000 rows and more. */
class DaySums {
  private readonly totals = new Map<string, DayTotals>();
  /** Refused visits by status, for each bot and side. */
  private readonly refused = new Map<string, Record<RefusedBy, Map<number, number>>>();
  private readonly pages = new Map<string, DayPage>();
  private visitsAll = 0;
  private visitsSampled = 0;

  constructor(private readonly lists: IpLists) {}

  add(row: CfRow): void {
    const visit = classify(row, this.lists);
    if (!visit) return;
    this.visitsAll += visit.count;
    if (row.sampleInterval > 1) this.visitsSampled += visit.count;

    let t = this.totals.get(visit.bot);
    if (!t) this.totals.set(visit.bot, (t = emptyTotals(visit.bot)));
    addVisit(t, visit);
    if (visit.kind === 'unconfirmed') return;
    if (visit.refusedBy) this.addRefusal(visit.bot, visit.refusedBy, visit.status, visit.count);
    // The search engines have totals only: their pages are no part of this feature.
    if (botById(visit.bot)?.group !== 'engines') this.addPage(visit);
  }

  private addRefusal(bot: string, by: RefusedBy, status: number, count: number): void {
    let sides = this.refused.get(bot);
    if (!sides) this.refused.set(bot, (sides = { cloudflare: new Map(), server: new Map() }));
    sides[by].set(status, (sides[by].get(status) ?? 0) + count);
  }

  private addPage({ bot, path, status, outcome, count }: ConfirmedVisit): void {
    const key = `${bot}\u0000${path}\u0000${status}\u0000${outcome}`;
    const page = this.pages.get(key);
    if (page) page.visits += count;
    else this.pages.set(key, { bot, path, status, outcome, visits: count });
  }

  private refusedStatusOf(t: DayTotals): number | null {
    const side = t.refusedCloudflare >= t.refusedServer ? 'cloudflare' : 'server';
    return topStatus(this.refused.get(t.bot)?.[side] ?? new Map());
  }

  result(fullHour: boolean): DayResult {
    const { visitsAll, visitsSampled } = this;
    const topPages = [...this.pages.values()]
      .sort(
        (a, b) =>
          b.visits - a.visits ||
          compareText(a.bot, b.bot) ||
          compareText(a.path, b.path) ||
          a.status - b.status,
      )
      .slice(0, PAGE_ROWS_PER_DAY);
    return {
      totals: [...this.totals.values()]
        .map((t) => ({ ...t, refusedStatus: this.refusedStatusOf(t) }))
        .sort((a, b) => compareText(a.bot, b.bot)),
      pages: topPages,
      estimated: fullHour || (visitsAll > 0 && visitsSampled / visitsAll > ESTIMATE_SHARE),
    };
  }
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

  const sums = new DaySums(lists);
  let fullHour = false;
  const load: LoadWindow = async (from, to, canSplit) => {
    const rows = await query(from, to);
    const full = rows.length >= limit;
    if (full && canSplit) return false;
    fullHour ||= full;
    for (const row of rows) sums.add(row);
    return true;
  };
  await loadWindow(load, new Date(start), new Date(start + 24 * HOUR_MS));
  return sums.result(fullHour);
}
