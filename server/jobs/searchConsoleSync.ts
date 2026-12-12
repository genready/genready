/**
 * Daily Search Console sync for paid plans.
 *
 * Once a day (at or after 04:00 UTC) every domain link whose owner has the
 * `searchConsole.history` feature gets its daily totals stored: the whole
 * 16 months on the first run, the last 7 days (or the gap since the last
 * sync) afterwards. One link's error is written on the link and never stops
 * the others. Owners who lose the feature keep their rows; the hourly cleanup
 * in server/cleanup.ts sets `historyLostAt` and deletes them 90 days later.
 *
 * PM2 runs one instance, so the "ran today" marker lives in memory.
 */
import { and, eq, isNull, sql } from 'drizzle-orm';
import { db } from '../db';
import { users } from '@shared/schemas/auth';
import { domains } from '@shared/schemas/domains';
import {
  searchConsoleConnections,
  searchConsoleDaily,
  searchConsoleDomainLinks,
  searchConsoleProperties,
} from '@shared/schemas/searchConsole';
import { hasFeature } from '@shared/plans';
import { resolveEffectivePlan } from '../services/usageService';
import { refreshProperties, withAccessToken } from '../services/searchConsole/connections';
import {
  GSC_CAPABILITIES,
  GoogleApiError,
  isSearchConsoleConfigured,
  queryAnalytics,
} from '../services/searchConsole/googleClient';
import { hostPageFilter } from '../services/searchConsole/matching';

const TICK_MS = 15 * 60 * 1000;
const RUN_HOUR_UTC = 4;
const DAY_MS = 24 * 60 * 60 * 1000;
const FIRST_RUN_MONTHS = 16;
/** Google has no generativeAi data before this day. */
const AI_START = '2026-05-18';
/** Google data is final about 3 days back. */
const LAG_DAYS = 3;
const REFRESH_DAYS = 7;
const UPSERT_CHUNK = 500;

/** Pauses that keep the job gentle on the Google API. Tests set them to 0. */
export const SYNC_PAUSES = { betweenLinksMs: 500, betweenDaysMs: 100 };

type Scope = 'overall' | 'generativeAi';

const sleep = (ms: number) =>
  ms > 0 ? new Promise<void>((res) => setTimeout(res, ms)) : Promise.resolve();

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const dayStart = (d: Date) =>
  new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY_MS);
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

/** Error class and Google status only. A message could echo request data. */
function errorLabel(err: unknown): string {
  return err instanceof GoogleApiError
    ? `GoogleApiError ${err.status}`
    : ((err as Error)?.name ?? 'Error');
}

interface LinkContext {
  linkId: string;
  domainId: string;
  hostname: string;
  propertyId: string;
  siteUrl: string;
  connectionId: string;
  connectionStatus: string;
  filtered: boolean;
  historyLoadedAt: Date | null;
  lastSyncedAt: Date | null;
  plan: string | null;
  role: string | null;
}

const contextFields = {
  linkId: searchConsoleDomainLinks.id,
  domainId: searchConsoleDomainLinks.domainId,
  hostname: domains.hostname,
  propertyId: searchConsoleDomainLinks.propertyId,
  siteUrl: searchConsoleProperties.siteUrl,
  connectionId: searchConsoleProperties.connectionId,
  connectionStatus: searchConsoleConnections.status,
  filtered: searchConsoleDomainLinks.filtered,
  historyLoadedAt: searchConsoleDomainLinks.historyLoadedAt,
  lastSyncedAt: searchConsoleDomainLinks.lastSyncedAt,
  plan: users.plan,
  role: users.role,
};

function selectContexts() {
  return db
    .select(contextFields)
    .from(searchConsoleDomainLinks)
    .innerJoin(domains, eq(domains.id, searchConsoleDomainLinks.domainId))
    .innerJoin(
      searchConsoleProperties,
      eq(searchConsoleProperties.id, searchConsoleDomainLinks.propertyId),
    )
    .innerJoin(
      searchConsoleConnections,
      eq(searchConsoleConnections.id, searchConsoleProperties.connectionId),
    )
    .innerJoin(users, eq(users.id, domains.userId));
}

/** First day of 16 months ago, UTC. */
function firstRunStart(now: Date): Date {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - FIRST_RUN_MONTHS, now.getUTCDate()),
  );
}

interface Window {
  overall: { start: string; end: string };
  ai: { start: string; end: string };
}

function syncWindow(link: LinkContext, now: Date): Window {
  const end = addDays(dayStart(now), -LAG_DAYS);
  const overallFloor = isoDay(firstRunStart(now));
  const aiFloor = overallFloor > AI_START ? overallFloor : AI_START;
  let start = overallFloor;
  if (link.historyLoadedAt) {
    let recent = addDays(end, -(REFRESH_DAYS - 1));
    if (link.lastSyncedAt) {
      const gap = addDays(dayStart(link.lastSyncedAt), -REFRESH_DAYS);
      if (gap < recent) recent = gap;
    }
    start = isoDay(recent) > overallFloor ? isoDay(recent) : overallFloor;
  }
  const endDay = isoDay(end);
  return {
    overall: { start, end: endDay },
    ai: { start: start > aiFloor ? start : aiFloor, end: endDay },
  };
}

interface DayTotals {
  date: string;
  clicks: number;
  impressions: number;
}

function toTotals(rows: { keys: string[]; clicks: number; impressions: number }[]): DayTotals[] {
  const out: DayTotals[] = [];
  for (const r of rows) {
    const date = r.keys[0];
    if (!date || !DATE_KEY.test(date)) continue;
    out.push({ date, clicks: Math.round(r.clicks), impressions: Math.round(r.impressions) });
  }
  return out;
}

const excluded = (name: string) => sql`excluded.${sql.identifier(name)}`;

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function upsertDays(
  tx: Tx,
  link: LinkContext,
  scope: Scope,
  days: DayTotals[],
): Promise<void> {
  for (let i = 0; i < days.length; i += UPSERT_CHUNK) {
    const chunk = days.slice(i, i + UPSERT_CHUNK).map((d) => ({
      domainId: link.domainId,
      propertyId: link.propertyId,
      date: d.date,
      scope,
      clicks: d.clicks,
      impressions: d.impressions,
    }));
    await tx
      .insert(searchConsoleDaily)
      .values(chunk)
      .onConflictDoUpdate({
        target: [searchConsoleDaily.domainId, searchConsoleDaily.date, searchConsoleDaily.scope],
        set: {
          propertyId: excluded('property_id'),
          clicks: excluded('clicks'),
          impressions: excluded('impressions'),
        },
      });
  }
}

/** Every day from `start` to `end` inclusive, as YYYY-MM-DD. */
function eachDay(start: string, end: string): string[] {
  const out: string[] = [];
  for (let d = new Date(`${start}T00:00:00Z`); isoDay(d) <= end; d = addDays(d, 1)) {
    out.push(isoDay(d));
  }
  return out;
}

async function fetchAiDays(
  token: string,
  link: LinkContext,
  range: { start: string; end: string },
  pageRegex: string | undefined,
): Promise<DayTotals[]> {
  if (GSC_CAPABILITIES.dateWithAi) {
    const rows = await queryAnalytics(token, link.siteUrl, {
      startDate: range.start,
      endDate: range.end,
      scope: 'generativeAi',
      dimensions: ['date'],
      pageRegex,
    });
    return toTotals(rows);
  }
  // Google does not combine the date dimension with the AI scope: one request per day.
  const out: DayTotals[] = [];
  const days = eachDay(range.start, range.end);
  for (let i = 0; i < days.length; i++) {
    if (i > 0) await sleep(SYNC_PAUSES.betweenDaysMs);
    const rows = await queryAnalytics(token, link.siteUrl, {
      startDate: days[i],
      endDate: days[i],
      scope: 'generativeAi',
      pageRegex,
    });
    const row = rows[0];
    if (row)
      out.push({
        date: days[i],
        clicks: Math.round(row.clicks),
        impressions: Math.round(row.impressions),
      });
  }
  return out;
}

/** This link, still on the property and history the context was read with. */
const sameLink = (link: LinkContext) =>
  and(
    eq(searchConsoleDomainLinks.id, link.linkId),
    eq(searchConsoleDomainLinks.propertyId, link.propertyId),
  );

const sameTime = (a: Date | null, b: Date | null) =>
  (a ? new Date(a).getTime() : null) === (b ? new Date(b).getTime() : null);

/**
 * Write the fetched days and the link timestamps in one transaction. The
 * link must still be on the property (and history marker) the context was
 * read with. A refresh, callback or disconnect can move the link while
 * Google answers, and writing the old property_id then would undo that move.
 * Returns false when the link changed or its property is gone: nothing is written.
 *
 * Lock order: the property row first (FOR KEY SHARE, the lock the daily
 * rows' foreign key check takes anyway), then the link row (FOR UPDATE). A
 * property delete locks the property first and then cascades to the link,
 * so both sides take the locks in the same order and cannot deadlock.
 */
async function writeDays(
  link: LinkContext,
  overall: DayTotals[],
  ai: DayTotals[],
  now: Date,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [property] = await tx
      .select({ id: searchConsoleProperties.id })
      .from(searchConsoleProperties)
      .where(eq(searchConsoleProperties.id, link.propertyId))
      .for('key share')
      .limit(1);
    if (!property) return false;
    const [locked] = await tx
      .select({ historyLoadedAt: searchConsoleDomainLinks.historyLoadedAt })
      .from(searchConsoleDomainLinks)
      .where(sameLink(link))
      .for('update')
      .limit(1);
    if (!locked || !sameTime(locked.historyLoadedAt, link.historyLoadedAt)) return false;
    await upsertDays(tx, link, 'overall', overall);
    await upsertDays(tx, link, 'generativeAi', ai);
    await tx
      .update(searchConsoleDomainLinks)
      .set({
        historyLoadedAt: link.historyLoadedAt ?? now,
        lastSyncedAt: now,
        lastError: null,
        updatedAt: now,
      })
      .where(sameLink(link));
    return true;
  });
}

type SyncResult = 'synced' | 'failed' | 'moved';

/**
 * Sync one link. Google first, with no lock held, then one transaction for
 * the writes. An error is written on the link. A link that moved or lost its
 * history during the fetches is skipped: the next run syncs it as it is then.
 */
async function syncLink(link: LinkContext, now: Date): Promise<SyncResult> {
  const win = syncWindow(link, now);
  const overallRegex = link.filtered ? hostPageFilter(link.hostname) : undefined;
  const aiRegex =
    link.filtered && GSC_CAPABILITIES.pageFilterWithAi ? hostPageFilter(link.hostname) : undefined;
  let written: boolean;
  try {
    const fetched = await withAccessToken(link.connectionId, async (token) => {
      let overall: DayTotals[] = [];
      let ai: DayTotals[] = [];
      if (win.overall.start <= win.overall.end) {
        const rows = await queryAnalytics(token, link.siteUrl, {
          startDate: win.overall.start,
          endDate: win.overall.end,
          scope: 'overall',
          dimensions: ['date'],
          pageRegex: overallRegex,
        });
        overall = toTotals(rows);
      }
      if (win.ai.start <= win.ai.end) {
        ai = await fetchAiDays(token, link, win.ai, aiRegex);
      }
      return { overall, ai };
    });
    written = await writeDays(link, fetched.overall, fetched.ai, now);
  } catch (err) {
    console.error(`[search-console-sync] Link ${link.linkId} failed: ${errorLabel(err)}`);
    try {
      await db
        .update(searchConsoleDomainLinks)
        .set({ lastError: errorLabel(err), updatedAt: now })
        .where(sameLink(link));
    } catch {
      // The link keeps its old state; the next run tries again.
    }
    return 'failed';
  }
  if (!written) {
    console.warn(`[search-console-sync] Link ${link.linkId} changed during the sync, skipped`);
    return 'moved';
  }
  return 'synced';
}

/**
 * Store the daily totals of one link. First run: 16 months overall and the AI
 * scope from 2026-05-18. Later runs: the last 7 days, or the gap since the
 * last sync when that is longer. An error is written on the link, not thrown.
 */
export async function syncDomainLink(linkId: string, now: Date): Promise<void> {
  const [link] = await selectContexts().where(eq(searchConsoleDomainLinks.id, linkId)).limit(1);
  if (!link) return;
  await syncLink(link, now);
}

async function usersWithActiveConnection(): Promise<string[]> {
  const rows = await db
    .select({ userId: searchConsoleConnections.userId })
    .from(searchConsoleConnections)
    .where(eq(searchConsoleConnections.status, 'active'));
  return [...new Set(rows.map((r) => r.userId))];
}

async function refreshAllUsers(): Promise<void> {
  let userIds: string[];
  try {
    userIds = await usersWithActiveConnection();
  } catch (err) {
    console.error(`[search-console-sync] Could not list users: ${errorLabel(err)}`);
    return;
  }
  for (const userId of userIds) {
    try {
      await refreshProperties(userId);
    } catch (err) {
      console.error(`[search-console-sync] Property refresh failed: ${errorLabel(err)}`);
    }
  }
}

const sameUtcDay = (a: Date, b: Date) => isoDay(a) === isoDay(b);

/**
 * The owner has the history feature and the Google connection is active.
 * Owners without the feature are skipped: the hourly cleanup marks and
 * clears historyLostAt.
 */
function canSync(link: LinkContext): boolean {
  const plan = resolveEffectivePlan(link.plan, link.role ?? undefined);
  return hasFeature(plan, 'searchConsole.history') && link.connectionStatus === 'active';
}

/** Users whose load after a connect is still going. One PM2 instance, so memory is enough. */
const loadingUsers = new Set<string>();
/** Users who asked again during their load: a domain added meanwhile gets one more pass. */
const reloadUsers = new Set<string>();

/** One pass over the user's links that have no history yet. Returns the number loaded. */
async function loadPass(userId: string, now: Date): Promise<number> {
  const links = await selectContexts().where(
    and(
      eq(domains.userId, userId),
      isNull(domains.archivedAt),
      isNull(searchConsoleDomainLinks.historyLoadedAt),
    ),
  );
  let loaded = 0;
  let first = true;
  for (const link of links) {
    if (!canSync(link)) continue;
    if (!first) await sleep(SYNC_PAUSES.betweenLinksMs);
    first = false;
    try {
      if ((await syncLink(link, now)) === 'synced') loaded++;
    } catch (err) {
      console.error(`[search-console-sync] Link ${link.linkId} failed: ${errorLabel(err)}`);
    }
  }
  return loaded;
}

/**
 * Right after a connect or a domain add: load the 16-month history of the
 * user's links that have none yet, so the chart does not wait for the next
 * 04:00 UTC run. The link then counts as synced today, and that run skips it.
 * A daily run on the same link at the same time is safe: writeDays writes
 * only the first result. A call during a running load makes that load do one
 * more pass. Returns the number of links loaded. Never throws.
 */
export async function loadNewHistory(userId: string, now: Date = new Date()): Promise<number> {
  if (!isSearchConsoleConfigured()) return 0;
  if (loadingUsers.has(userId)) {
    reloadUsers.add(userId);
    return 0;
  }
  loadingUsers.add(userId);
  let loaded = 0;
  try {
    do {
      reloadUsers.delete(userId);
      loaded += await loadPass(userId, now);
    } while (reloadUsers.has(userId));
  } catch (err) {
    console.error(`[search-console-sync] History load after connect failed: ${errorLabel(err)}`);
  } finally {
    loadingUsers.delete(userId);
    reloadUsers.delete(userId);
  }
  return loaded;
}

/**
 * Refresh the links of every user once, then sync each link of an owner with
 * the feature, one at a time. It does not touch `historyLostAt`: the hourly
 * cleanup owns that. Never throws.
 */
export async function runDailySearchConsoleSync(
  now: Date,
): Promise<{ synced: number; failed: number }> {
  const result = { synced: 0, failed: 0 };
  try {
    await refreshAllUsers();
    const all = await selectContexts().where(isNull(domains.archivedAt));
    let first = true;
    for (const link of all) {
      try {
        if (!canSync(link)) continue;
        // A restart after 04:00 starts the job again: do not repeat a link that synced today.
        if (link.lastSyncedAt && sameUtcDay(link.lastSyncedAt, now)) continue;
        if (!first) await sleep(SYNC_PAUSES.betweenLinksMs);
        first = false;
        const outcome = await syncLink(link, now);
        if (outcome === 'synced') result.synced++;
        else if (outcome === 'failed') result.failed++;
      } catch (err) {
        result.failed++;
        console.error(`[search-console-sync] Link ${link.linkId} failed: ${errorLabel(err)}`);
      }
    }
  } catch (err) {
    console.error(`[search-console-sync] Run failed: ${errorLabel(err)}`);
  }
  return result;
}

let lastRunDay: string | null = null;
let running = false;

/** Tests only. */
export function resetSearchConsoleSyncState(): void {
  lastRunDay = null;
  running = false;
  loadingUsers.clear();
  reloadUsers.clear();
}

/**
 * One scheduler tick. Runs the sync when it is 04:00 UTC or later, no run
 * started today, and none is going. Returns true when it ran.
 */
export async function tickSearchConsoleSync(
  now: Date = new Date(),
  run: (now: Date) => Promise<unknown> = runDailySearchConsoleSync,
): Promise<boolean> {
  if (!isSearchConsoleConfigured()) return false;
  if (now.getUTCHours() < RUN_HOUR_UTC) return false;
  const day = isoDay(now);
  if (lastRunDay === day) return false;
  if (running) {
    console.log('[search-console-sync] Previous run still in progress, skipping tick');
    return false;
  }
  running = true;
  lastRunDay = day;
  try {
    await run(now);
  } catch (err) {
    console.error(`[search-console-sync] Run failed: ${errorLabel(err)}`);
  } finally {
    running = false;
  }
  return true;
}

export function startSearchConsoleSyncJob(): NodeJS.Timeout {
  const tick = () =>
    void tickSearchConsoleSync().catch((err) =>
      console.error(`[search-console-sync] Tick failed: ${errorLabel(err)}`),
    );
  tick();
  return setInterval(tick, TICK_MS);
}
