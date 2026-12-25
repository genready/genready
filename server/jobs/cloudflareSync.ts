/**
 * Nightly sync of the AI bot visits from Cloudflare.
 *
 * Once a day (at or after 02:00 UTC) every linked site whose owner has the feature
 * `analytics.aiBots` gets its missing full UTC days, oldest first. A new link gets the last
 * 30 days, newest first, right after the connect or in the next run. A connect also loads the
 * days that the known links missed. One link's error is written on the link as a label and
 * never stops the others.
 *
 * PM2 runs one instance, so the "ran today" marker and the running syncs live in memory. A
 * run holds the rows of one query of one site at a time. Log lines hold ids and error labels
 * only: no path, hostname, token or IP address.
 */
import { and, eq, isNull, ne, or } from 'drizzle-orm';
import { db } from '../db';
import { AI_BOT_CATALOG, FIRST_LOAD_DAYS } from '@shared/aiBots';
import { hasFeature } from '@shared/plans';
import {
  cloudflareConnections,
  cloudflareDomainLinks,
  cloudflareZones,
} from '@shared/schemas/aiBots';
import { users } from '@shared/schemas/auth';
import { domains } from '@shared/schemas/domains';
import {
  CloudflareApiError,
  CloudflareGrantRevokedError,
  CloudflareTokenEndpointError,
  cloudflareState,
  hostHasTraffic,
  queryBotRows,
  readZoneLimits,
} from '../services/aiBots/cloudflareClient';
import { ACCESS_LOST, ZONE_MISSING, refreshZonesAndLinks } from '../services/aiBots/connections';
import {
  CloudflareConnectionNotFoundError,
  errorLabel,
  withCloudflareToken,
} from '../services/aiBots/connectionTokens';
import { SETTLE_HOURS, lastSettledDay } from '../services/aiBots/days';
import { getIpLists } from '../services/aiBots/ipLists';
import { loadDay, type QueryWindow } from '../services/aiBots/loadDay';
import {
  replaceDay,
  storeHasTraffic,
  storeLinkError,
  storeRobotsCheck,
  type DayProgress,
} from '../services/aiBots/store';
import { addDays, dayToMs, todayUtc } from '../services/aiTracking/schedule';
import { fetchRobots } from '../services/findings/reportArtifacts';
import { RobotsLimitError, blockedBots, parseRobots } from '../services/siteChecks/robotsEval';
import { resolveEffectivePlan } from '../services/usageService';
import { limitConcurrency, type Limited } from '../utils/limitConcurrency';
import { createLogger } from '../utils/logger';

const log = createLogger('cloudflareSync');

const TICK_MS = 15 * 60 * 1000;

/**
 * Pauses that keep the job gentle on Cloudflare and on this process. Cloudflare allows 300
 * GraphQL queries in 5 minutes for a user. One second before each query keeps ONE flow below
 * that. A load after a connect beside the nightly run is two flows and can pass the limit: the
 * client then waits and repeats the query. Tests set them to 0.
 */
export const SYNC_PAUSES = { betweenLinksMs: 500, betweenRequestsMs: 1000 };

const sleep = (ms: number) =>
  ms > 0 ? new Promise<void>((resolve) => setTimeout(resolve, ms)) : Promise.resolve();

/**
 * A clock that starts at `now`. A run can take hours, also past midnight, so each site gets
 * the time at its own start and not the start of the run.
 */
function clockFrom(now: Date): () => Date {
  const offsetMs = now.getTime() - Date.now();
  return () => new Date(Date.now() + offsetMs);
}

function hasAiBots(owner: { plan: string | null; role: string | null }): boolean {
  return hasFeature(resolveEffectivePlan(owner.plan, owner.role ?? undefined), 'analytics.aiBots');
}

// --- Days ---

/**
 * The full UTC days to load: never today, never a day that ended less than 2 hours ago and
 * never a day that the zone does not keep in full.
 * A first load takes the last 30 days, newest first, so the screen fills from the useful end.
 * A later run takes the days after the last synced one, oldest first, so a failure leaves no
 * gap. Days of a gap that are older than the zone keeps are lost.
 */
export function daysToLoad(
  link: { historyLoadedAt: Date | null; lastSyncedDay: string | null },
  notOlderThanS: number,
  now: Date,
): string[] {
  const oldestMs = now.getTime() - notOlderThanS * 1000;
  const lastSynced = link.historyLoadedAt ? link.lastSyncedDay : null;
  const days: string[] = [];
  for (let day = lastSettledDay(now); dayToMs(day) >= oldestMs; day = addDays(day, -1)) {
    if (lastSynced ? day <= lastSynced : days.length === FIRST_LOAD_DAYS) break;
    days.push(day);
  }
  return link.historyLoadedAt ? days.reverse() : days;
}

// --- One link ---

const linkFields = {
  domainId: cloudflareDomainLinks.domainId,
  hostname: domains.hostname,
  zoneRowId: cloudflareDomainLinks.zoneRowId,
  zoneId: cloudflareZones.zoneId,
  connectionId: cloudflareZones.connectionId,
  historyLoadedAt: cloudflareDomainLinks.historyLoadedAt,
  lastSyncedDay: cloudflareDomainLinks.lastSyncedDay,
  plan: users.plan,
  role: users.role,
};

interface LinkContext {
  domainId: string;
  hostname: string;
  zoneRowId: string;
  zoneId: string;
  connectionId: string;
  historyLoadedAt: Date | null;
  lastSyncedDay: string | null;
  plan: string | null;
  role: string | null;
}

/** The link of a site, or null when the site must not sync now. */
async function readSyncableLink(domainId: string): Promise<LinkContext | null> {
  const [link] = await db
    .select(linkFields)
    .from(cloudflareDomainLinks)
    .innerJoin(domains, eq(domains.id, cloudflareDomainLinks.domainId))
    .innerJoin(cloudflareZones, eq(cloudflareZones.id, cloudflareDomainLinks.zoneRowId))
    .innerJoin(cloudflareConnections, eq(cloudflareConnections.id, cloudflareZones.connectionId))
    .innerJoin(users, eq(users.id, domains.userId))
    .where(
      and(
        eq(cloudflareDomainLinks.domainId, domainId),
        eq(cloudflareConnections.status, 'active'),
        eq(domains.verificationStatus, 'verified'),
        isNull(domains.archivedAt),
        isNull(domains.pausedAt),
        or(
          isNull(cloudflareDomainLinks.lastError),
          ne(cloudflareDomainLinks.lastError, ZONE_MISSING),
        ),
      ),
    )
    .limit(1);
  return link && hasAiBots(link) ? link : null;
}

function isUpToDate(link: LinkContext, now: Date): boolean {
  if (!link.historyLoadedAt || !link.lastSyncedDay) return false;
  return link.lastSyncedDay >= lastSettledDay(now);
}

/**
 * The label that the link stores for an error. A 401 or 403 gets here only when a fresh token
 * was refused too. A failure of the token endpoint is no lost access: see its error class.
 */
function linkErrorOf(err: unknown): string {
  if (
    err instanceof CloudflareGrantRevokedError ||
    (err instanceof CloudflareApiError && (err.status === 401 || err.status === 403))
  ) {
    return ACCESS_LOST;
  }
  const fromCloudflare =
    err instanceof CloudflareApiError || err instanceof CloudflareTokenEndpointError;
  return fromCloudflare ? 'cloudflare_error' : 'sync_error';
}

const hostsOf = (link: LinkContext) => [link.hostname, `www.${link.hostname}`];

/** One request to Cloudflare after the pause. Each asks for the token: a long load outlives one. */
async function request<T>(link: LinkContext, fn: (token: string) => Promise<T>): Promise<T> {
  await sleep(SYNC_PAUSES.betweenRequestsMs);
  return withCloudflareToken(link.connectionId, fn);
}

/** What the link records with day `index` of `days`. A first load counts only when complete. */
function progressAfter(link: LinkContext, days: string[], index: number, now: Date): DayProgress {
  if (link.historyLoadedAt) return { lastSyncedDay: days[index] };
  return index === days.length - 1 ? { lastSyncedDay: days[0], historyLoadedAt: now } : {};
}

/** 'moved': the link is gone or uses another zone now. */
type SyncResult = 'synced' | 'failed' | 'moved' | 'skipped';

/** Loads and stores the missing days, one at a time. Throws at the first day that fails. */
async function syncDays(link: LinkContext, now: Date): Promise<SyncResult> {
  const hosts = hostsOf(link);
  const { notOlderThanS, maxPageSize } = await request(link, (token) =>
    readZoneLimits(token, link.zoneId),
  );
  const days = daysToLoad(link, notOlderThanS, now);
  if (days.length === 0) {
    await storeLinkError(link.domainId, link.zoneRowId, 'history_too_short');
    return 'failed';
  }
  const lists = await getIpLists(now);
  // loadDay splits a window that is as full as the limit, so both need the same number.
  const limit = maxPageSize;
  const query: QueryWindow = (from, to) =>
    request(link, (token) => queryBotRows(token, { zoneId: link.zoneId, hosts, from, to, limit }));

  let anyRows = false;
  for (const [index, day] of days.entries()) {
    const result = await loadDay(day, query, limit, lists);
    const progress = progressAfter(link, days, index, now);
    if (!(await replaceDay(link.domainId, link.zoneRowId, day, result, progress))) return 'moved';
    anyRows ||= result.totals.length > 0;
  }
  if (!anyRows) await checkTraffic(link, notOlderThanS, now);
  return 'synced';
}

/**
 * No bot came: does the site use the Cloudflare proxy at all? A failure changes nothing, but a
 * connection that is gone stops the sync.
 */
async function checkTraffic(link: LinkContext, notOlderThanS: number, now: Date): Promise<void> {
  try {
    const hasTraffic = await request(link, (token) =>
      hostHasTraffic(token, link.zoneId, hostsOf(link), now, notOlderThanS),
    );
    await storeHasTraffic(link.domainId, link.zoneRowId, hasTraffic);
  } catch (err) {
    if (err instanceof CloudflareConnectionNotFoundError) throw err;
    log.warn({ domainId: link.domainId, err: errorLabel(err) }, 'traffic check failed');
  }
}

/** Stores which bots robots.txt blocks from the home page. A failure never fails the sync. */
async function checkRobots(link: LinkContext, now: Date): Promise<void> {
  try {
    const robots = await fetchRobots(`https://${link.hostname}`);
    let blocked: string[] | null = null;
    if (robots.kind === 'missing') blocked = [];
    if (robots.kind === 'ok') {
      const ids = AI_BOT_CATALOG.map((b) => b.id);
      // Over the limit of the check we do not know, as for a file we could not read.
      blocked = await blockedBots(parseRobots(robots.body), ids, ['/']).then(
        ([bots]) => bots,
        (err: unknown) => {
          if (err instanceof RobotsLimitError) return null;
          throw err;
        },
      );
    }
    await storeRobotsCheck(link.domainId, blocked, now);
  } catch (err) {
    log.warn({ domainId: link.domainId, err: errorLabel(err) }, 'robots.txt check failed');
  }
}

/** Logs an error of a sync and writes its label on the link. */
async function recordFailure(domainId: string, link: LinkContext | null, err: unknown) {
  const label = linkErrorOf(err);
  log.warn({ domainId, label, err: errorLabel(err) }, 'Cloudflare sync of a site failed');
  // When this write fails too, the link keeps its old state and the next run tries again.
  if (link) await storeLinkError(domainId, link.zoneRowId, label).catch(() => undefined);
}

/** Syncs a site when it may sync and misses a day. An error goes on the link. Never throws. */
async function syncIfDue(domainId: string, now: Date): Promise<SyncResult> {
  let link: LinkContext | null = null;
  let result: SyncResult;
  try {
    link = await readSyncableLink(domainId);
    if (!link || isUpToDate(link, now)) return 'skipped';
    result = await syncDays(link, now);
  } catch (err) {
    // A disconnect between two requests: its link is gone or moved.
    result = err instanceof CloudflareConnectionNotFoundError ? 'moved' : 'failed';
    if (result === 'failed') await recordFailure(domainId, link, err);
  }
  if (result === 'moved') log.info({ domainId }, 'the link changed during the sync, stopped');
  else if (link) await checkRobots(link, now);
  return result;
}

/** The syncs that run now, by site. */
const runningSites = new Map<string, Promise<SyncResult>>();

/**
 * One sync of a site at a time. A second caller waits, then reads the link again: it finds
 * the days loaded and skips, or loads what the first one could not.
 */
async function syncSite(domainId: string, now: Date): Promise<SyncResult> {
  while (runningSites.has(domainId)) await runningSites.get(domainId);
  const work = syncIfDue(domainId, now).finally(() => runningSites.delete(domainId));
  runningSites.set(domainId, work);
  return work;
}

/** Syncs the sites one after the other, with a pause after each one that did work. */
async function syncSites(
  domainIds: string[],
  clock: () => Date,
  limit: Limited = (task) => task(),
): Promise<{ synced: number; failed: string[] }> {
  let synced = 0;
  const failed: string[] = [];
  for (const domainId of domainIds) {
    const result = await limit(() => syncSite(domainId, clock()));
    if (result === 'skipped') continue;
    if (result === 'synced') synced++;
    if (result === 'failed') failed.push(domainId);
    await sleep(SYNC_PAUSES.betweenLinksMs);
  }
  return { synced, failed };
}

const siteFields = {
  domainId: cloudflareDomainLinks.domainId,
  historyLoadedAt: cloudflareDomainLinks.historyLoadedAt,
};

/** The ids of the sites that have their history, and of the ones that need a first load. */
function byHistory(rows: { domainId: string; historyLoadedAt: Date | null }[]) {
  const ids = (wanted: boolean) =>
    rows.filter((r) => (r.historyLoadedAt !== null) === wanted).map((r) => r.domainId);
  return { known: ids(true), first: ids(false) };
}

// --- Nightly run ---

/** Lists the zones of a user again and links new sites. The known links work without it. */
async function refreshUser(userId: string): Promise<void> {
  try {
    await refreshZonesAndLinks(userId);
  } catch (err) {
    log.warn({ userId, err: errorLabel(err) }, 'Cloudflare zone refresh failed');
  }
}

/**
 * The users, or the one user, with an active connection and the feature. A user who lost the
 * feature gets no token refresh, no zone list and no new link.
 */
async function connectedUsers(userId?: string): Promise<string[]> {
  const rows = await db
    .select({ userId: cloudflareConnections.userId, plan: users.plan, role: users.role })
    .from(cloudflareConnections)
    .innerJoin(users, eq(users.id, cloudflareConnections.userId))
    .where(
      and(
        eq(cloudflareConnections.status, 'active'),
        userId ? eq(cloudflareConnections.userId, userId) : undefined,
      ),
    );
  return [...new Set(rows.filter(hasAiBots).map((r) => r.userId))];
}

/** The users of the nightly run. After an error none: the known links still sync. */
async function usersToRefresh(): Promise<string[]> {
  try {
    return await connectedUsers();
  } catch (err) {
    log.error({ err: errorLabel(err) }, 'listing the Cloudflare users failed');
    return [];
  }
}

/**
 * Refreshes the zones and links of every user, then syncs each link that misses a day. A
 * second run on the same day repeats only what failed. Never throws.
 */
export async function runCloudflareSync(now: Date): Promise<{ synced: number; failed: number }> {
  if (cloudflareState() !== 'enabled') return { synced: 0, failed: 0 };
  const clock = clockFrom(now);
  for (const userId of await usersToRefresh()) {
    await refreshUser(userId);
    await sleep(SYNC_PAUSES.betweenLinksMs);
  }
  try {
    // Ids only: the run can take hours, so each link is read right before its sync.
    const { known, first } = byHistory(await db.select(siteFields).from(cloudflareDomainLinks));
    // A first load has 30 days: the known sites do not wait for it.
    const { synced, failed } = await syncSites([...known, ...first], clock);
    return { synced, failed: failed.length };
  } catch (err) {
    log.error({ err: errorLabel(err) }, 'Cloudflare sync run failed');
    return { synced: 0, failed: 0 };
  }
}

// --- Load after a connect ---

interface UserPass {
  /** List the zones and link new sites before the load. */
  refresh: boolean;
}

/** The users whose run goes, with the pass that calls asked for since, or null. */
const userRuns = new Map<string, UserPass | null>();

/**
 * How many sites load at the same time after a connect, over all users. A user asks for a place
 * for one site at a time, so the users take turns: an account with 50 new sites does not hold up
 * an account with one. The nightly run is one flow and needs no place.
 */
const SITES_AT_ONCE = 3;
let limitSites = limitConcurrency(SITES_AT_ONCE);

/**
 * How many users list their zones at the same time after they verify a site. A token refresh holds
 * a database connection until Cloudflare answers, up to 30 seconds. It has its own places, so a
 * new link does not wait for the loads.
 */
const REFRESHES_AT_ONCE = 3;
let limitRefreshes = limitConcurrency(REFRESHES_AT_ONCE);

/** The user's sites with a link. The new links first: their screen is empty. */
async function linkedSites(userId: string): Promise<string[]> {
  const rows = await db
    .select(siteFields)
    .from(cloudflareDomainLinks)
    .innerJoin(domains, eq(domains.id, cloudflareDomainLinks.domainId))
    .where(eq(domains.userId, userId));
  const { known, first } = byHistory(rows);
  return [...first, ...known];
}

/**
 * The refresh and the loads of a user, one run at a time. All calls during a pass together ask
 * for one more pass, so a site that was linked or verified meanwhile is not missed. A site that
 * failed is not tried again in the same run. Returns the number of links loaded. Never throws.
 */
async function runForUser(userId: string, asked: UserPass, now: Date): Promise<number> {
  const running = userRuns.has(userId);
  userRuns.set(userId, { refresh: asked.refresh || Boolean(userRuns.get(userId)?.refresh) });
  if (running) return 0;
  return loadPasses(userId, clockFrom(now));
}

/** Runs the passes of a user until no call asks for one more. Never throws. */
async function loadPasses(userId: string, clock: () => Date): Promise<number> {
  let loaded = 0;
  const failed = new Set<string>();
  try {
    for (let pass = userRuns.get(userId); pass; pass = userRuns.get(userId)) {
      userRuns.set(userId, null);
      if (pass.refresh && (await connectedUsers(userId)).length > 0) {
        await limitRefreshes(() => refreshUser(userId));
      }
      const sites = (await linkedSites(userId)).filter((id) => !failed.has(id));
      const result = await syncSites(sites, clock, limitSites);
      loaded += result.synced;
      result.failed.forEach((id) => failed.add(id));
    }
  } catch (err) {
    log.error({ userId, err: errorLabel(err) }, 'Cloudflare load of a user failed');
  } finally {
    userRuns.delete(userId);
  }
  return loaded;
}

/**
 * Right after a connect: loads the first 30 days of the user's new links and, after a
 * reconnect, the days that the known links missed, so the screen does not wait for the next
 * run. A link that is up to date costs no call. During a running load it returns 0, and that
 * load does one more pass. Returns the number of links loaded. Never throws.
 */
export async function loadNewCloudflareHistory(
  userId: string,
  now: Date = new Date(),
): Promise<number> {
  if (cloudflareState() !== 'enabled') return 0;
  return runForUser(userId, { refresh: false }, now);
}

/**
 * After a site becomes verified: links it to a zone when the user has an active connection,
 * then loads what its links miss. Fire and forget: it never delays or fails the caller.
 */
export function cloudflareAfterDomainVerified(userId: string): void {
  if (cloudflareState() !== 'enabled') return;
  void runForUser(userId, { refresh: true }, new Date());
}

// --- Schedule ---

let lastRunDay: string | null = null;
let running = false;

/** Tests only. */
export function resetCloudflareSyncState(): void {
  lastRunDay = null;
  running = false;
  runningSites.clear();
  userRuns.clear();
  limitSites = limitConcurrency(SITES_AT_ONCE);
  limitRefreshes = limitConcurrency(REFRESHES_AT_ONCE);
}

/**
 * One scheduler tick. Runs the sync when it is 02:00 UTC or later, no run started today, and
 * none is going. Returns true when it ran.
 */
export async function tickCloudflareSync(
  now: Date = new Date(),
  run: (now: Date) => Promise<unknown> = runCloudflareSync,
): Promise<boolean> {
  if (cloudflareState() !== 'enabled') return false;
  if (now.getUTCHours() < SETTLE_HOURS) return false;
  const day = todayUtc(now);
  if (running || lastRunDay === day) return false;
  running = true;
  lastRunDay = day;
  try {
    await run(now);
  } catch (err) {
    log.error({ err: errorLabel(err) }, 'Cloudflare sync run failed');
  } finally {
    running = false;
  }
  return true;
}

export function startCloudflareSyncJob(): NodeJS.Timeout {
  // A tick never throws.
  const tick = () => void tickCloudflareSync();
  tick();
  return setInterval(tick, TICK_MS);
}
