/**
 * Nightly sync of the AI bot visits from Cloudflare.
 *
 * Once a day (at or after 02:00 UTC) every linked site whose owner has the feature
 * `analytics.aiBots` gets its missing full UTC days, oldest first. A new link gets the last
 * 30 days, newest first, right after the connect or in the next run. One link's error is
 * written on the link as a label and never stops the others.
 *
 * PM2 runs one instance, so the "ran today" marker and the running syncs live in memory. A
 * run holds the rows of one day of one site at a time. Log lines hold ids and error labels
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
  cloudflareState,
  hostHasTraffic,
  queryBotRows,
  readZoneLimits,
} from '../services/aiBots/cloudflareClient';
import {
  CloudflareConnectionNotFoundError,
  ZONE_MISSING,
  errorLabel,
  refreshZonesAndLinks,
  withCloudflareToken,
} from '../services/aiBots/connections';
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
import { isAllowed, parseRobots } from '../services/siteChecks/robotsEval';
import { resolveEffectivePlan } from '../services/usageService';
import { createLogger } from '../utils/logger';

const log = createLogger('cloudflareSync');

const TICK_MS = 15 * 60 * 1000;
const RUN_HOUR_UTC = 2;

/**
 * Pauses that keep the job gentle on Cloudflare and on this process. Cloudflare allows 300
 * GraphQL queries in 5 minutes for a user: one second before each query stays below that.
 * Tests set them to 0.
 */
export const SYNC_PAUSES = { betweenLinksMs: 500, betweenRequestsMs: 1000 };

const sleep = (ms: number) =>
  ms > 0 ? new Promise<void>((resolve) => setTimeout(resolve, ms)) : Promise.resolve();

// --- Days ---

/**
 * The full UTC days to load, never today and never a day that the zone does not keep in full.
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
  const yesterday = addDays(todayUtc(now), -1);
  const lastSynced = link.historyLoadedAt ? link.lastSyncedDay : null;
  const days: string[] = [];
  for (let day = yesterday; dayToMs(day) >= oldestMs; day = addDays(day, -1)) {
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
  if (!link) return null;
  const plan = resolveEffectivePlan(link.plan, link.role ?? undefined);
  return hasFeature(plan, 'analytics.aiBots') ? link : null;
}

function hasYesterday(link: LinkContext, now: Date): boolean {
  if (!link.historyLoadedAt || !link.lastSyncedDay) return false;
  return link.lastSyncedDay >= addDays(todayUtc(now), -1);
}

/** The label that the link stores for an error. */
function linkErrorOf(err: unknown): string {
  if (
    err instanceof CloudflareGrantRevokedError ||
    err instanceof CloudflareConnectionNotFoundError ||
    (err instanceof CloudflareApiError && (err.status === 401 || err.status === 403))
  ) {
    return 'access_lost';
  }
  return err instanceof CloudflareApiError ? 'cloudflare_error' : 'sync_error';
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
  if (!anyRows) await checkTraffic(link, now);
  return 'synced';
}

/** No bot came: does the site use the Cloudflare proxy at all? A failure changes nothing. */
async function checkTraffic(link: LinkContext, now: Date): Promise<void> {
  try {
    const hasTraffic = await request(link, (token) =>
      hostHasTraffic(token, link.zoneId, hostsOf(link), now),
    );
    await storeHasTraffic(link.domainId, link.zoneRowId, hasTraffic);
  } catch (err) {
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
      const rules = parseRobots(robots.body);
      blocked = AI_BOT_CATALOG.map((b) => b.id).filter((id) => !isAllowed(rules, id, '/'));
    }
    await storeRobotsCheck(link.domainId, blocked, now);
  } catch (err) {
    log.warn({ domainId: link.domainId, err: errorLabel(err) }, 'robots.txt check failed');
  }
}

/** Syncs a site when it may sync and misses a day. An error goes on the link. Never throws. */
async function syncIfDue(domainId: string, now: Date): Promise<SyncResult> {
  let link: LinkContext | null = null;
  let result: SyncResult;
  try {
    link = await readSyncableLink(domainId);
    if (!link || hasYesterday(link, now)) return 'skipped';
    result = await syncDays(link, now);
  } catch (err) {
    const label = linkErrorOf(err);
    log.warn({ domainId, label, err: errorLabel(err) }, 'Cloudflare sync of a site failed');
    if (!link) return 'failed';
    // When this write fails too, the link keeps its old state and the next run tries again.
    await storeLinkError(domainId, link.zoneRowId, label).catch(() => undefined);
    result = 'failed';
  }
  if (result === 'moved') log.info({ domainId }, 'the link changed during the sync, stopped');
  else await checkRobots(link, now);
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
  sites: { domainId: string }[],
  now: Date,
): Promise<{ synced: number; failed: number }> {
  const count = { synced: 0, failed: 0 };
  for (const { domainId } of sites) {
    const result = await syncSite(domainId, now);
    if (result === 'skipped') continue;
    if (result !== 'moved') count[result]++;
    await sleep(SYNC_PAUSES.betweenLinksMs);
  }
  return count;
}

// --- Nightly run ---

/** Lists the zones of each user with an active connection again, and links new sites. */
async function refreshAllUsers(): Promise<void> {
  const rows = await db
    .select({ userId: cloudflareConnections.userId })
    .from(cloudflareConnections)
    .where(eq(cloudflareConnections.status, 'active'));
  for (const userId of new Set(rows.map((r) => r.userId))) {
    try {
      await refreshZonesAndLinks(userId);
    } catch (err) {
      log.warn({ userId, err: errorLabel(err) }, 'Cloudflare zone refresh failed');
    }
    await sleep(SYNC_PAUSES.betweenLinksMs);
  }
}

/**
 * Refreshes the zones and links of every user, then syncs each link that misses a day. A
 * second run on the same day repeats only what failed. Never throws.
 */
export async function runCloudflareSync(now: Date): Promise<{ synced: number; failed: number }> {
  if (cloudflareState() !== 'enabled') return { synced: 0, failed: 0 };
  try {
    await refreshAllUsers();
    // Ids only: the run can take hours, so each link is read right before its sync.
    const sites = await db
      .select({ domainId: cloudflareDomainLinks.domainId })
      .from(cloudflareDomainLinks);
    return await syncSites(sites, now);
  } catch (err) {
    log.error({ err: errorLabel(err) }, 'Cloudflare sync run failed');
    return { synced: 0, failed: 0 };
  }
}

// --- First load ---

/** Users whose load after a connect is still going. */
const loadingUsers = new Set<string>();
/** Users who asked again during their load: a site linked meanwhile gets one more pass. */
const reloadUsers = new Set<string>();

/**
 * Right after a connect or a new verified site: loads the first 30 days of the user's links
 * that have no history yet, so the screen does not wait for the next run. A call during a
 * running load makes that load do one more pass. Returns the number of links loaded. Never
 * throws.
 */
export async function loadNewCloudflareHistory(
  userId: string,
  now: Date = new Date(),
): Promise<number> {
  if (cloudflareState() !== 'enabled') return 0;
  if (loadingUsers.has(userId)) {
    reloadUsers.add(userId);
    return 0;
  }
  loadingUsers.add(userId);
  let loaded = 0;
  try {
    do {
      reloadUsers.delete(userId);
      const sites = await db
        .select({ domainId: cloudflareDomainLinks.domainId })
        .from(cloudflareDomainLinks)
        .innerJoin(domains, eq(domains.id, cloudflareDomainLinks.domainId))
        .where(and(eq(domains.userId, userId), isNull(cloudflareDomainLinks.historyLoadedAt)));
      loaded += (await syncSites(sites, now)).synced;
    } while (reloadUsers.has(userId));
  } catch (err) {
    log.error({ userId, err: errorLabel(err) }, 'first Cloudflare load failed');
  } finally {
    loadingUsers.delete(userId);
    reloadUsers.delete(userId);
  }
  return loaded;
}

/**
 * After a site becomes verified: links it to a zone when the user has an active connection,
 * then loads its first days. Fire and forget: it never delays or fails the caller.
 */
export function cloudflareAfterDomainVerified(userId: string): void {
  if (cloudflareState() !== 'enabled') return;
  void (async () => {
    const [connection] = await db
      .select({ id: cloudflareConnections.id })
      .from(cloudflareConnections)
      .where(
        and(eq(cloudflareConnections.userId, userId), eq(cloudflareConnections.status, 'active')),
      )
      .limit(1);
    if (!connection) return;
    await refreshZonesAndLinks(userId);
    await loadNewCloudflareHistory(userId);
  })().catch((err) =>
    log.warn({ userId, err: errorLabel(err) }, 'Cloudflare link after a verified site failed'),
  );
}

// --- Schedule ---

let lastRunDay: string | null = null;
let running = false;

/** Tests only. */
export function resetCloudflareSyncState(): void {
  lastRunDay = null;
  running = false;
  runningSites.clear();
  loadingUsers.clear();
  reloadUsers.clear();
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
  if (now.getUTCHours() < RUN_HOUR_UTC) return false;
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
