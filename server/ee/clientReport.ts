import { createHash } from 'node:crypto';
import { and, asc, eq, gte, inArray, isNotNull, max, ne, or } from 'drizzle-orm';
import { AI_ENGINES, type AiEngine } from '@shared/aiTracking';
import { clients } from '@shared/schemas/agency';
import { aiTrackingProfiles, aiTrackingWeekly } from '@shared/schemas/aiTracking';
import { aiBriefs, aiGapBuilds } from '@shared/schemas/aiGaps';
import { findings } from '@shared/schemas/findings';
import { domains, type Domain } from '@shared/schemas/domains';
import { RULES } from '@shared/findings/rules';
import { REPORT_TOP_PLACES } from '@shared/ee/agency';
import type {
  ClientReportData,
  ClientReportFix,
  ClientReportSite,
  PeriodShare,
} from '@shared/ee/clientReport';
import type { WeekView } from '@shared/aiVisibilityTypes';
import { db } from '../db';
import { getBrief, getGapList } from '../services/aiGaps/briefs';
import { weekStartOf } from '../services/aiTracking/analysis';
import { addDays, todayUtc } from '../services/aiTracking/schedule';
import { toWeekView, type WeeklyRow } from '../services/aiTracking/views';
import { ownerKeyForDomain } from '../services/findings/store';
import { getFindingsSummary } from '../services/findings/summary';
import { liveSitesOf } from './clientPortal';
import { ClientNotFoundError } from './errors';

/**
 * The data of the client report PDF. It reads stored results only (see
 * clientPortal.ts for what the tests prove about that). The visibility numbers
 * of all sites come from one batched read of the weekly table. The other reads
 * run per site, at most SITES_AT_A_TIME sites at once, so one report never
 * holds more than that many connections of the pool.
 */

/** Weeks in each of the 2 periods. */
const PERIOD_WEEKS = 4;
/**
 * Sites that are read at the same time. The pool has 20 connections and every
 * other request uses it too. Inside a site the reads run one after the other
 * and getGapList runs 3 at a time, so a report holds at most 3 x 3 = 9.
 */
export const SITES_AT_A_TIME = 3;

// --- Pure -----------------------------------------------------------------------

interface Point {
  answers: number;
  pct: number | null;
}

/** The mean of the points, weighted by their answers. Null when no point has an answer. */
function weightedMean(points: readonly Point[]): number | null {
  let answers = 0;
  let sum = 0;
  for (const { answers: n, pct } of points) {
    if (n > 0 && pct !== null) {
      answers += n;
      sum += n * pct;
    }
  }
  return answers === 0 ? null : sum / answers;
}

/**
 * The share of answers that name the brand over the weeks of a period: the
 * mean of the weeks weighted by their answers, overall and for each engine.
 * The low value is the lowest low of the weeks and the high value the highest
 * high. Everything is null when the weeks have no answer.
 */
export function periodShare(weeks: readonly WeekView[]): PeriodShare {
  const mentionedPct = weightedMean(
    weeks.map((w) => ({ answers: w.answers, pct: w.mentionedPct })),
  );
  const counted = mentionedPct === null ? [] : weeks.filter((w) => w.answers > 0);
  const lows = counted.flatMap((w) => (w.lowPct === null ? [] : [w.lowPct]));
  const highs = counted.flatMap((w) => (w.highPct === null ? [] : [w.highPct]));
  return {
    mentionedPct,
    lowPct: lows.length > 0 ? Math.min(...lows) : null,
    highPct: highs.length > 0 ? Math.max(...highs) : null,
    engines: AI_ENGINES.map((engine) => ({
      engine,
      mentionedPct: weightedMean(
        weeks.flatMap((w) => {
          const e = w.engines.find((x) => x.engine === engine);
          return e ? [{ answers: e.answers, pct: e.mentionedPct }] : [];
        }),
      ),
    })),
  };
}

/** The 2 periods of 4 weeks: the weeks to this week, and the 4 weeks before them. The last day is today. */
export function reportPeriods(now: Date): {
  periodStart: string;
  periodEnd: string;
  previousStart: string;
  thisWeek: string;
} {
  const thisWeek = weekStartOf(now);
  const periodStart = addDays(thisWeek, -7 * (PERIOD_WEEKS - 1));
  return {
    periodStart,
    periodEnd: todayUtc(now),
    previousStart: addDays(periodStart, -7 * PERIOD_WEEKS),
    thisWeek,
  };
}

// --- Reads ----------------------------------------------------------------------

/** The name of a client of this owner, or null for any other client. */
export async function clientNameOf(ownerId: string, clientId: string): Promise<string | null> {
  const [row] = await db
    .select({ name: clients.name })
    .from(clients)
    .where(and(eq(clients.id, clientId), eq(clients.ownerId, ownerId)))
    .limit(1);
  return row?.name ?? null;
}

/** The live sites of the client (not paused, not archived), by hostname. */
function liveSitesByHostname(ownerId: string, clientId: string): Promise<{ domain: Domain }[]> {
  return liveSitesOf(clientId, ownerId).orderBy(asc(domains.hostname), asc(domains.id));
}

/**
 * The weeks of every site from `from` on, in 2 reads for all sites. The rules
 * are those of getOverview: a site with no profile, or with a draft that is
 * not reviewed, has no weeks and is not in the map. For the others, the rows of
 * a week become one WeekView with toWeekView, the function that readWeeks uses.
 */
async function readWeeksOfSites(
  domainIds: readonly string[],
  from: string,
): Promise<Map<string, WeekView[]>> {
  const result = new Map<string, WeekView[]>();
  if (domainIds.length === 0) return result;
  const ids = [...domainIds];
  const [profiles, rows] = await Promise.all([
    db
      .select({ domainId: aiTrackingProfiles.domainId })
      .from(aiTrackingProfiles)
      .where(
        and(
          inArray(aiTrackingProfiles.domainId, ids),
          or(ne(aiTrackingProfiles.status, 'draft'), isNotNull(aiTrackingProfiles.reviewedAt)),
        ),
      ),
    db
      .select()
      .from(aiTrackingWeekly)
      .where(and(inArray(aiTrackingWeekly.domainId, ids), gte(aiTrackingWeekly.weekStart, from)))
      .orderBy(asc(aiTrackingWeekly.weekStart)),
  ]);

  const byWeek = new Map<string, Map<string, WeeklyRow[]>>();
  for (const r of rows) {
    const row: WeeklyRow = {
      week_start: r.weekStart,
      engine: r.engine as AiEngine | 'all',
      branded: r.branded,
      answers: r.answers,
      mentioned: r.mentioned,
      cited: r.cited,
      aio_queries: r.aioQueries,
      aio_present: r.aioPresent,
      run_days: r.runDays,
      low_pct: r.lowPct,
      high_pct: r.highPct,
    };
    const weeks = byWeek.get(r.domainId) ?? new Map<string, WeeklyRow[]>();
    weeks.set(r.weekStart, [...(weeks.get(r.weekStart) ?? []), row]);
    byWeek.set(r.domainId, weeks);
  }
  for (const { domainId } of profiles) {
    const weeks = byWeek.get(domainId) ?? new Map<string, WeeklyRow[]>();
    result.set(
      domainId,
      [...weeks].map(([weekStart, own]) => toWeekView(weekStart, own)),
    );
  }
  return result;
}

const fixLabel = (ruleId: string): string => RULES[ruleId]?.metric ?? ruleId;

export interface FixRow {
  id: string;
  ruleId: string;
  status: string;
  primaryUrl: string | null;
  lastVerifiedAt: Date | null;
}

/**
 * Pure. The fixes that count as verified in the period: the finding is verified
 * NOW (a reopened, pending or regressed finding keeps its old check time and
 * is not a fix) and its check fell on a day from `periodStart` to `periodEnd`.
 * Oldest day first.
 */
export function verifiedFixes(
  rows: readonly FixRow[],
  periodStart: string,
  periodEnd: string,
): (ClientReportFix & { date: string })[] {
  return rows
    .flatMap((r) => {
      if (r.status !== 'verified' || !r.lastVerifiedAt) return [];
      const date = r.lastVerifiedAt.toISOString().slice(0, 10);
      if (date < periodStart || date > periodEnd) return [];
      return [
        { id: r.id, ruleId: r.ruleId, label: fixLabel(r.ruleId), primaryUrl: r.primaryUrl, date },
      ];
    })
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        a.ruleId.localeCompare(b.ruleId) ||
        a.id.localeCompare(b.id),
    )
    .map(({ id: _id, ...fix }) => fix);
}

/** The findings of one site that were checked from `periodStart` on and are verified now. One read. */
async function readFixRows(domainId: string, periodStart: string): Promise<FixRow[]> {
  return db
    .select({
      id: findings.id,
      ruleId: findings.ruleId,
      status: findings.status,
      primaryUrl: findings.primaryUrl,
      lastVerifiedAt: findings.lastVerifiedAt,
    })
    .from(findings)
    .where(
      and(
        eq(findings.ownerKey, ownerKeyForDomain(domainId)),
        eq(findings.status, 'verified'),
        gte(findings.lastVerifiedAt, new Date(`${periodStart}T00:00:00Z`)),
      ),
    );
}

/** The fixes of one site: verified in the period and still verified, and the open regressions. */
async function readFixes(
  domainId: string,
  periodStart: string,
  periodEnd: string,
  now: Date,
): Promise<ClientReportSite['fixes']> {
  const [rows, summary] = await Promise.all([
    readFixRows(domainId, periodStart),
    getFindingsSummary(domainId, now),
  ]);
  const regressions = summary.regressions.map((r) => ({
    ruleId: r.ruleId,
    label: r.label,
    primaryUrl: r.primaryUrl,
    regressedAt: r.regressedAt,
  }));
  return { verified: verifiedFixes(rows, periodStart, periodEnd), regressions };
}

/** The top places of the week and the plans that were made or done in the period. Prove only for a done plan. */
async function readGaps(
  domainId: string,
  periodStart: string,
  now: Date,
): Promise<NonNullable<ClientReportSite['gaps']>> {
  const list = await getGapList(domainId, now);
  const since = `${periodStart}T00:00:00.000Z`;
  const inPeriod = (iso: string | null) => iso !== null && iso >= since;
  const plans: NonNullable<ClientReportSite['gaps']>['plans'] = [];
  for (const b of list.briefs.filter((x) => inPeriod(x.createdAt) || inPeriod(x.doneAt))) {
    plans.push({
      title: b.title,
      kind: b.kind,
      status: b.status,
      prove: b.status === 'done' ? ((await getBrief(domainId, b.id, now))?.prove ?? null) : null,
    });
  }
  return {
    weekStart: list.weekStart,
    top: [...list.places].sort((a, b) => a.rank - b.rank).slice(0, REPORT_TOP_PLACES),
    plans,
  };
}

async function readSite(
  site: Domain,
  weeks: { current: WeekView[]; previous: WeekView[] } | undefined,
  periodStart: string,
  periodEnd: string,
  now: Date,
): Promise<ClientReportSite> {
  // One after the other: a site holds 3 connections at most (see SITES_AT_A_TIME).
  const gaps = weeks ? await readGaps(site.id, periodStart, now) : null;
  const fixes = await readFixes(site.id, periodStart, periodEnd, now);
  return {
    domainId: site.id,
    hostname: site.hostname,
    displayName: site.displayName?.trim() || null,
    visibility: weeks
      ? { current: periodShare(weeks.current), previous: periodShare(weeks.previous) }
      : null,
    gaps,
    fixes,
  };
}

/** Run `fn` on the items, `size` at a time, and keep the order. */
async function inGroups<T, R>(
  items: readonly T[],
  size: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  }
  return out;
}

/**
 * The report of one client. Null when the client is not a client of the owner.
 * Queries: 2 for the client and its sites, 2 for the weeks of all sites, then
 * per site 1 for the fix days and 1 for the findings, and for a site with
 * tracking also the gap list (see getGapList) and 1 plan read per done plan.
 */
export async function buildClientReportData(
  ownerId: string,
  clientId: string,
  now: Date,
): Promise<ClientReportData | null> {
  const clientName = await clientNameOf(ownerId, clientId);
  if (clientName === null) return null;
  const sites = (await liveSitesByHostname(ownerId, clientId)).map((r) => r.domain);
  const { periodStart, periodEnd, previousStart } = reportPeriods(now);

  const all = await readWeeksOfSites(
    sites.map((s) => s.id),
    previousStart,
  );
  const split = (id: string) => {
    const weeks = all.get(id);
    return weeks
      ? {
          current: weeks.filter((w) => w.weekStart >= periodStart),
          previous: weeks.filter((w) => w.weekStart >= previousStart && w.weekStart < periodStart),
        }
      : undefined;
  };

  const reports = await inGroups(sites, SITES_AT_A_TIME, (site) =>
    readSite(site, split(site.id), periodStart, periodEnd, now),
  );
  const pooled = (pick: 'current' | 'previous') =>
    periodShare(sites.flatMap((s) => split(s.id)?.[pick] ?? [])).mentionedPct;
  return {
    clientName,
    periodStart,
    periodEnd,
    totals: {
      sites: reports.length,
      visibility: { current: pooled('current'), previous: pooled('previous') },
      fixes: reports.reduce((sum, r) => sum + r.fixes.verified.length, 0),
    },
    sites: reports,
  };
}

const stamp = (value: Date | string | null | undefined): string =>
  value === null || value === undefined ? '' : new Date(value).toISOString();

/**
 * A short tag of the data of the report, for the cache key of the PDF: the
 * first 12 hex characters of a sha1 over the end of the period, the sites, the
 * client name and the newest change of the rows that the report reads. 6 reads.
 * Throws ClientNotFoundError for a client that is not of the owner.
 */
export async function clientReportVersion(
  ownerId: string,
  clientId: string,
  now: Date,
  knownName?: string,
): Promise<string> {
  // A caller that read the name already (sendClientReport) passes it: one read less.
  const clientName = knownName ?? (await clientNameOf(ownerId, clientId));
  if (clientName === null) throw new ClientNotFoundError();
  const sites = (await liveSitesByHostname(ownerId, clientId)).map((r) => r.domain);
  const ids = sites.map((s) => s.id).sort();
  const { periodEnd } = reportPeriods(now);

  let changes: string[] = [];
  if (ids.length > 0) {
    const keys = ids.map(ownerKeyForDomain);
    const [[weekly], [builds], [plans], [finds]] = await Promise.all([
      db
        .select({ at: max(aiTrackingWeekly.updatedAt) })
        .from(aiTrackingWeekly)
        .where(inArray(aiTrackingWeekly.domainId, ids)),
      db
        .select({ at: max(aiGapBuilds.builtAt), week: max(aiGapBuilds.weekStart) })
        .from(aiGapBuilds)
        .where(inArray(aiGapBuilds.domainId, ids)),
      db
        .select({
          created: max(aiBriefs.createdAt),
          done: max(aiBriefs.doneAt),
          closed: max(aiBriefs.closedAt),
        })
        .from(aiBriefs)
        .where(inArray(aiBriefs.domainId, ids)),
      db
        .select({
          updated: max(findings.updatedAt),
          verified: max(findings.lastVerifiedAt),
          regressed: max(findings.regressedAt),
        })
        .from(findings)
        .where(inArray(findings.ownerKey, keys)),
    ]);
    changes = [
      stamp(weekly?.at),
      stamp(builds?.at),
      builds?.week ?? '',
      stamp(plans?.created),
      stamp(plans?.done),
      stamp(plans?.closed),
      stamp(finds?.updated),
      stamp(finds?.verified),
      stamp(finds?.regressed),
    ];
  }
  const names = sites.map((s) => [s.id, s.hostname, s.displayName ?? ''].join('|')).sort();
  return createHash('sha1')
    .update(JSON.stringify([periodEnd, ids, clientName, names, changes]))
    .digest('hex')
    .slice(0, 12);
}
