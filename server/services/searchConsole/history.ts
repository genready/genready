/**
 * Stored Search Console history of one domain, for paid plans: the daily
 * series, the days GenReady fixes were verified, and the numbers 28 days
 * before and after one fix.
 *
 * The series and the site-level before/after read the stored daily rows and
 * make no Google call. A page-level before/after asks Google live (one page
 * filter, both scopes, both windows) and caches each answer for 12 hours.
 * getFixImpact does not throw for anything Google or the database can do
 * once the finding is found. The two not-found errors are for the route.
 */
import { and, eq, gte, isNotNull, lte } from 'drizzle-orm';
import { db } from '../../db';
import { findings } from '@shared/schemas/findings';
import { searchConsoleDaily } from '@shared/schemas/searchConsole';
import { ownerKeyForDomain } from '../findings/store';
import { ttlCache } from './cache';
import { withAccessToken } from './connections';
import { GSC_CAPABILITIES, GrantRevokedError, queryAnalytics } from './googleClient';
import { DomainNotFoundError, errorLabel, loadTarget, type Target } from './liveData';
import { pageUrlFilter } from './matching';
import type {
  FixImpact,
  FixMarker,
  SeriesRange,
  SeriesRow,
  Totals,
} from '@shared/searchConsoleTypes';

export { DomainNotFoundError };

export type { FixImpact, FixMarker, SeriesRange, SeriesRow, Totals };

export class FindingNotFoundError extends Error {
  constructor() {
    super('Finding not found');
    this.name = 'FindingNotFoundError';
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;
const FINAL_DATA_LAG_DAYS = 3;
const WINDOW_DAYS = 28;
const RANGE_DAYS: Record<SeriesRange, number> = { '28d': 28, '3m': 90, '16m': 486 };
/** The first day Google reports AI answers (the sync job uses the same day). */
const AI_DATA_START = '2026-05-18';
const HISTORY_MONTHS = 16;
const CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const CACHE_MAX_ENTRIES = 1000;

const pageTotals = ttlCache<Totals>(CACHE_MAX_ENTRIES, CACHE_TTL_MS);

export function clearFixImpactCache(): void {
  pageTotals.clear();
}

const ZERO: Totals = Object.freeze({ clicks: 0, impressions: 0 });
const addTotals = (a: Totals, clicks: number, impressions: number): Totals => ({
  clicks: a.clicks + clicks,
  impressions: a.impressions + impressions,
});

const isoDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const dayMs = (iso: string): number => Date.parse(`${iso}T00:00:00Z`);
const utcMidnight = (d: Date): number =>
  Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());

/** The range ends 3 days before today (UTC): the last day Google has final data for. */
export function seriesRange(
  range: SeriesRange,
  now: Date = new Date(),
): { start: string; end: string } {
  const end = utcMidnight(now) - FINAL_DATA_LAG_DAYS * DAY_MS;
  return { start: isoDay(end - (RANGE_DAYS[range] - 1) * DAY_MS), end: isoDay(end) };
}

/** Throws DomainNotFoundError unless the domain is the user's and not archived. Returns its link. */
export async function assertDomainOwned(
  userId: string,
  domainId: string,
): Promise<Target | 'no_property'> {
  return loadTarget(userId, domainId);
}

/**
 * A filtered link while Google cannot filter AI answers by page: the stored
 * AI rows are the whole property's. The UI says so, as the 28-day totals do.
 */
export function wholePropertyNote(
  target: Target | 'no_property',
): { property: string; aiScopeWholeProperty: true } | Record<string, never> {
  if (target === 'no_property' || !target.filtered || GSC_CAPABILITIES.pageFilterWithAi) return {};
  return { property: target.siteUrl, aiScopeWholeProperty: true };
}

/**
 * One row per day inside the stored span only: from the earliest stored day
 * (or the range start, if later) to the latest stored day (or the range end,
 * if earlier). Days outside it are left out, so the chart never draws a zero
 * for data that was never stored. Inside the span a day with no web row is
 * 0. The AI numbers have their own span: from the first stored AI day (never
 * before 2026-05-18, when Google starts AI data) to the last one. A day
 * outside it is null (unknown, drawn as a gap), a day inside it with no row is 0.
 */
export async function getDailySeries(
  domainId: string,
  range: SeriesRange,
  now: Date = new Date(),
): Promise<SeriesRow[]> {
  const bounds = seriesRange(range, now);
  const rows = await db
    .select({
      date: searchConsoleDaily.date,
      scope: searchConsoleDaily.scope,
      clicks: searchConsoleDaily.clicks,
      impressions: searchConsoleDaily.impressions,
    })
    .from(searchConsoleDaily)
    .where(eq(searchConsoleDaily.domainId, domainId));
  if (rows.length === 0) return [];

  let earliest = rows[0].date;
  let latest = rows[0].date;
  let aiFirst: string | null = null;
  let aiLast: string | null = null;
  const web = new Map<string, number>();
  const ai = new Map<string, Totals>();
  for (const row of rows) {
    if (row.date < earliest) earliest = row.date;
    if (row.date > latest) latest = row.date;
    if (row.scope === 'generativeAi' && row.date >= AI_DATA_START) {
      if (!aiFirst || row.date < aiFirst) aiFirst = row.date;
      if (!aiLast || row.date > aiLast) aiLast = row.date;
    }
    if (row.date < bounds.start || row.date > bounds.end) continue;
    if (row.scope === 'generativeAi') {
      ai.set(row.date, addTotals(ai.get(row.date) ?? ZERO, row.clicks, row.impressions));
    } else if (row.scope === 'overall') {
      web.set(row.date, (web.get(row.date) ?? 0) + row.clicks);
    }
  }

  const from = earliest > bounds.start ? earliest : bounds.start;
  const to = latest < bounds.end ? latest : bounds.end;
  const series: SeriesRow[] = [];
  for (let ms = dayMs(from); ms <= dayMs(to); ms += DAY_MS) {
    const date = isoDay(ms);
    const inAiSpan = aiFirst !== null && aiLast !== null && date >= aiFirst && date <= aiLast;
    const aiDay = inAiSpan ? (ai.get(date) ?? ZERO) : null;
    series.push({
      date,
      aiClicks: aiDay ? aiDay.clicks : null,
      aiImpressions: aiDay ? aiDay.impressions : null,
      webClicks: web.get(date) ?? 0,
    });
  }
  return series;
}

/**
 * The series and the markers on its days. A marker outside the days the
 * series covers has no place on the chart, so it is left out.
 */
export async function getDailyHistory(
  domainId: string,
  range: SeriesRange,
  now: Date = new Date(),
): Promise<{ series: SeriesRow[]; markers: FixMarker[] }> {
  const series = await getDailySeries(domainId, range, now);
  if (series.length === 0) return { series, markers: [] };
  const first = series[0].date;
  const last = series[series.length - 1].date;
  const markers = (await getFixMarkers(domainId, first)).filter((m) => m.date <= last);
  return { series, markers };
}

/**
 * The days a fix of this domain was verified, ascending. A finding counts
 * whatever its status is now: a regressed fix still marks its verification day.
 */
export async function getFixMarkers(domainId: string, from: string): Promise<FixMarker[]> {
  const rows = await db
    .select({
      id: findings.id,
      ruleId: findings.ruleId,
      primaryUrl: findings.primaryUrl,
      lastVerifiedAt: findings.lastVerifiedAt,
    })
    .from(findings)
    .where(
      and(
        eq(findings.ownerKey, ownerKeyForDomain(domainId)),
        isNotNull(findings.lastVerifiedAt),
        gte(findings.lastVerifiedAt, new Date(`${from}T00:00:00Z`)),
      ),
    );

  const byDay = new Map<string, FixMarker['fixes']>();
  for (const row of rows) {
    if (!row.lastVerifiedAt) continue;
    const date = new Date(row.lastVerifiedAt).toISOString().slice(0, 10);
    const list = byDay.get(date) ?? [];
    list.push({ findingId: row.id, ruleId: row.ruleId, primaryUrl: row.primaryUrl ?? null });
    byDay.set(date, list);
  }
  return [...byDay.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, fixes]) => ({
      date,
      fixes: fixes.sort(
        (a, b) => a.ruleId.localeCompare(b.ruleId) || a.findingId.localeCompare(b.findingId),
      ),
    }));
}

interface Window {
  start: string;
  end: string;
}

const NO_NUMBERS = { ai: null, web: null } as const;

function result(
  base: Pick<FixImpact, 'status' | 'level' | 'daysAfter'> & { reason?: FixImpact['reason'] },
  numbers?: Pick<FixImpact, 'before' | 'after'>,
): FixImpact {
  return {
    ...base,
    before: numbers?.before ?? { ...NO_NUMBERS },
    after: numbers?.after ?? { ...NO_NUMBERS },
  };
}

/** Which sides and scopes of a site-level before/after the stored history covers. */
interface Coverage {
  before: { ai: boolean; web: boolean };
  after: { ai: boolean; web: boolean };
}

/** First day of 16 months before `d` (UTC), the start of the sync job's first load. */
function firstLoadStart(d: Date): string {
  return isoDay(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - HISTORY_MONTHS, d.getUTCDate()));
}

/**
 * Does the stored history of one scope cover the days from `start` on? Yes
 * when the first full load reached back that far (Google leaves out days
 * without traffic, so the first stored row can be later than that). Else yes
 * only when a row on or before `start` is stored.
 */
async function covers(
  domainId: string,
  scope: 'overall' | 'generativeAi',
  loadFloor: string | null,
  start: string,
): Promise<boolean> {
  if (loadFloor && start >= loadFloor) return true;
  const [row] = await db
    .select({ date: searchConsoleDaily.date })
    .from(searchConsoleDaily)
    .where(
      and(
        eq(searchConsoleDaily.domainId, domainId),
        eq(searchConsoleDaily.scope, scope),
        lte(searchConsoleDaily.date, start),
      ),
    )
    .limit(1);
  return Boolean(row);
}

async function siteCoverage(
  domainId: string,
  historyLoadedAt: Date | null,
  before: Window,
  after: Window | null,
): Promise<Coverage> {
  const webFloor = historyLoadedAt ? firstLoadStart(new Date(historyLoadedAt)) : null;
  let aiFloor: string | null = null;
  if (webFloor) aiFloor = webFloor > AI_DATA_START ? webFloor : AI_DATA_START;
  const side = async (win: Window) => {
    const [web, ai] = await Promise.all([
      covers(domainId, 'overall', webFloor, win.start),
      covers(domainId, 'generativeAi', aiFloor, win.start),
    ]);
    return { ai, web };
  };
  const b = await side(before);
  if (!after) return { before: b, after: { ai: false, web: false } };
  // The after window starts later, so a covered before side covers it too.
  const a = b.web && b.ai ? { ...b } : await side(after);
  return { before: b, after: a };
}

/** Site level: sums of the stored daily rows. No Google call. A side or scope not wanted is null. */
async function siteTotals(
  domainId: string,
  before: Window,
  after: Window | null,
  want: Coverage,
): Promise<Pick<FixImpact, 'before' | 'after'>> {
  const last = after ? after.end : before.end;
  const rows = await db
    .select({
      date: searchConsoleDaily.date,
      scope: searchConsoleDaily.scope,
      clicks: searchConsoleDaily.clicks,
      impressions: searchConsoleDaily.impressions,
    })
    .from(searchConsoleDaily)
    .where(
      and(
        eq(searchConsoleDaily.domainId, domainId),
        gte(searchConsoleDaily.date, before.start),
        lte(searchConsoleDaily.date, last),
      ),
    );

  const sums = {
    before: { ai: ZERO, web: ZERO },
    after: { ai: ZERO, web: ZERO },
  };
  for (const row of rows) {
    const side =
      row.date >= before.start && row.date <= before.end
        ? sums.before
        : after && row.date >= after.start && row.date <= after.end
          ? sums.after
          : null;
    if (!side) continue;
    const key = row.scope === 'generativeAi' ? 'ai' : row.scope === 'overall' ? 'web' : null;
    if (key) side[key] = addTotals(side[key], row.clicks, row.impressions);
  }
  return {
    before: {
      ai: want.before.ai ? sums.before.ai : null,
      web: want.before.web ? sums.before.web : null,
    },
    after: after
      ? {
          ai: want.after.ai ? sums.after.ai : null,
          web: want.after.web ? sums.after.web : null,
        }
      : { ...NO_NUMBERS },
  };
}

/**
 * Page level: live queries with a page regex (http/https, www and a trailing
 * slash all match), cached per window and scope.
 */
async function pageNumbers(
  target: Target,
  pageUrl: string,
  before: Window,
  after: Window | null,
  wantBeforeAi: boolean,
  wantAfterAi: boolean,
): Promise<Pick<FixImpact, 'before' | 'after'>> {
  // Google can filter the AI scope by page only if the probe says so (it does since 2026-12-11).
  // Read at call time: the probe result decides, and tests flip it.
  const aiByPage = GSC_CAPABILITIES.pageFilterWithAi;
  const pageRegex = pageUrlFilter(pageUrl);
  const jobs: { side: 'before' | 'after'; key: 'ai' | 'web'; win: Window; cacheKey: string }[] = [];
  const add = (side: 'before' | 'after', key: 'ai' | 'web', win: Window) =>
    jobs.push({
      side,
      key,
      win,
      cacheKey: [
        target.propertyId,
        pageRegex,
        win.start,
        win.end,
        key === 'ai' ? 'generativeAi' : 'overall',
      ].join('|'),
    });
  add('before', 'web', before);
  if (wantBeforeAi && aiByPage) add('before', 'ai', before);
  if (after) {
    add('after', 'web', after);
    if (wantAfterAi && aiByPage) add('after', 'ai', after);
  }

  const values = new Map<string, Totals>();
  const missing = jobs.filter((job) => {
    const hit = pageTotals.get(job.cacheKey);
    if (hit) values.set(job.cacheKey, hit);
    return !hit;
  });
  if (missing.length > 0) {
    await withAccessToken(target.connectionId, async (token) => {
      for (const job of missing) {
        const rows = await queryAnalytics(token, target.siteUrl, {
          startDate: job.win.start,
          endDate: job.win.end,
          scope: job.key === 'ai' ? 'generativeAi' : 'overall',
          pageRegex,
        });
        const total = rows.reduce((t, r) => addTotals(t, r.clicks, r.impressions), {
          clicks: 0,
          impressions: 0,
        });
        pageTotals.set(job.cacheKey, total);
        values.set(job.cacheKey, total);
      }
    });
  }

  const out = { before: { ai: null, web: null }, after: { ai: null, web: null } } as {
    before: FixImpact['before'];
    after: FixImpact['after'];
  };
  for (const job of jobs) out[job.side][job.key] = values.get(job.cacheKey) ?? null;
  return out;
}

/**
 * The 28 days before and up to 28 days after the day a fix was verified (UTC).
 * Throws DomainNotFoundError (not the user's domain) and FindingNotFoundError
 * (not a finding of this domain). Nothing else escapes: a Google, revoked or
 * database failure is `status: 'error'`.
 */
export async function getFixImpact(
  userId: string,
  domainId: string,
  findingId: string,
  today: Date = new Date(),
): Promise<FixImpact> {
  const target = await loadTarget(userId, domainId);
  const [finding] = await db
    .select({
      scopeLevel: findings.scopeLevel,
      primaryUrl: findings.primaryUrl,
      lastVerifiedAt: findings.lastVerifiedAt,
    })
    .from(findings)
    .where(
      and(
        eq(findings.id, findingId),
        eq(findings.userId, userId),
        eq(findings.ownerKey, ownerKeyForDomain(domainId)),
      ),
    )
    .limit(1);
  if (!finding) throw new FindingNotFoundError();

  const pageUrl = finding.scopeLevel === 'page' && finding.primaryUrl ? finding.primaryUrl : null;
  const level: FixImpact['level'] = pageUrl ? 'page' : 'site';
  if (!finding.lastVerifiedAt) return result({ status: 'not_available', level, daysAfter: 0 });

  const todayMs = utcMidnight(today);
  const lastFinal = todayMs - FINAL_DATA_LAG_DAYS * DAY_MS;
  const v = utcMidnight(new Date(finding.lastVerifiedAt));
  const before: Window = { start: isoDay(v - WINDOW_DAYS * DAY_MS), end: isoDay(v - DAY_MS) };
  const afterEndMs = Math.min(v + (WINDOW_DAYS - 1) * DAY_MS, lastFinal);
  const daysAfter = afterEndMs >= v ? Math.round((afterEndMs - v) / DAY_MS) + 1 : 0;
  const after: Window | null = daysAfter > 0 ? { start: isoDay(v), end: isoDay(afterEndMs) } : null;

  const beforeAiMissing = before.start < AI_DATA_START;
  const wantAfterAi = after !== null && after.start >= AI_DATA_START;
  const reason = beforeAiMissing ? ({ reason: 'before_ai_data' } as const) : {};
  const base = { level, daysAfter } as const;

  const cutoff = new Date(todayMs);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - HISTORY_MONTHS);
  if (pageUrl && dayMs(before.start) < cutoff.getTime()) {
    return result({ status: 'not_available', reason: 'outside_window', ...base });
  }

  const link = target === 'no_property' ? null : target;
  if (!link) return result({ status: 'not_available', ...base });

  try {
    if (pageUrl) {
      if (link.connectionStatus === 'revoked') return result({ status: 'error', ...base });
      const numbers = await pageNumbers(
        link,
        pageUrl,
        before,
        after,
        !beforeAiMissing,
        wantAfterAi,
      );
      const pageReason = GSC_CAPABILITIES.pageFilterWithAi
        ? reason
        : ({ reason: 'ai_page_unsupported' } as const);
      return result({ status: 'ok', ...pageReason, ...base }, numbers);
    }
    // A side the stored history does not cover is null, never a 0.
    const covered = await siteCoverage(domainId, link.historyLoadedAt, before, after);
    const want: Coverage = {
      before: { web: covered.before.web, ai: !beforeAiMissing && covered.before.ai },
      after: { web: after !== null && covered.after.web, ai: wantAfterAi && covered.after.ai },
    };
    const incomplete =
      !covered.before.web ||
      (!beforeAiMissing && !covered.before.ai) ||
      (after !== null && (!covered.after.web || (wantAfterAi && !covered.after.ai)));
    const anyNumber = want.before.web || want.before.ai || want.after.web || want.after.ai;
    if (!anyNumber) {
      return result({ status: 'not_available', reason: 'history_incomplete', ...base });
    }
    const numbers = await siteTotals(domainId, before, after, want);
    const siteReason = incomplete ? ({ reason: 'history_incomplete' } as const) : reason;
    const note = want.before.ai || want.after.ai ? wholePropertyNote(link) : {};
    return { ...result({ status: 'ok', ...siteReason, ...base }, numbers), ...note };
  } catch (err) {
    if (!(err instanceof GrantRevokedError)) {
      console.warn(`[search-console] fix impact failed: ${errorLabel(err)}`);
    }
    return result({ status: 'error', ...base });
  }
}
