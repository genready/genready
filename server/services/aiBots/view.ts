/**
 * The data of the screen "AI bot visits" of one site, built from the stored rows. It reads only
 * the database: no call to Cloudflare or to the customer's site. Every query is limited to a
 * site that the owner has. No answer holds an IP address, a token or an error text.
 */
import { and, eq, gte, inArray, isNull, lte } from 'drizzle-orm';
import { db } from '../../db';
import {
  AI_BOT_CATALOG,
  SCREEN_DAYS,
  WARNING_DAYS,
  WARNING_MIN_REFUSED,
  WARNING_MIN_SHARE,
  botById,
} from '@shared/aiBots';
import type {
  AiBotLine,
  AiBotRefusedBy,
  AiBotState,
  AiBotView,
  AiBotWarning,
} from '@shared/aiBotTypes';
import {
  aiBotDaily,
  aiBotIntentionalBlocks,
  aiBotSites,
  cloudflareConnections,
  cloudflareDomainLinks,
  cloudflareZones,
} from '@shared/schemas/aiBots';
import { domains } from '@shared/schemas/domains';
import { addDays } from '../aiTracking/schedule';
import { DomainNotFoundError } from '../searchConsole/liveData';
import { ACCESS_LOST } from './connections';
import { lastSettledDay } from './days';
import { loadFixFirst } from './fixFirst';
import { zoneForHost } from './zoneMatch';

/** The id is no bot of the catalog. */
export class UnknownBotError extends Error {
  constructor() {
    super('Unknown bot');
    this.name = 'UnknownBotError';
  }
}

export type DailyRow = typeof aiBotDaily.$inferSelect;

// --- Numbers ---

const refusedOf = (r: DailyRow) => r.refusedCloudflare + r.refusedServer;
const errorsOf = (r: DailyRow) => r.notFound + r.serverError;
const confirmedOf = (r: DailyRow) => r.read + refusedOf(r) + errorsOf(r);
const sum = (rows: DailyRow[], value: (r: DailyRow) => number) =>
  rows.reduce((total, r) => total + value(r), 0);

/** The side with more refusals. Cloudflare wins a tie, as in the day loader. */
function sideOf(rows: DailyRow[]): AiBotRefusedBy {
  const byCloudflare = sum(rows, (r) => r.refusedCloudflare);
  return byCloudflare >= sum(rows, (r) => r.refusedServer) ? 'cloudflare' : 'server';
}

/**
 * The refusals in the rows of one bot: how many, which side, and the status that this side
 * gave last. The stored status of a day belongs to the side with more refusals on that day, so
 * only those days count for the status. The side of the sum leads on at least one day.
 */
export function refusalOf(
  rows: DailyRow[],
): { visits: number; by: AiBotRefusedBy; status: number } | null {
  const days = rows.filter((r) => refusedOf(r) > 0);
  if (days.length === 0) return null;
  const by = sideOf(days);
  const [latest] = days
    .filter((r) => sideOf([r]) === by && r.refusedStatus !== null)
    .sort((a, b) => (a.date < b.date ? 1 : -1));
  // The loader stores a status with every refusal. 403 is the usual one if a row has none.
  return { visits: sum(days, refusedOf), by, status: latest?.refusedStatus ?? 403 };
}

/**
 * The bots that the site refuses too often. `rows` are the rows of the 7 warning days: a day
 * without bots has no row, so this function cannot find the 7 days itself. A block of a
 * training bot, a block in robots.txt and a block on purpose are the owner's choice.
 */
export function warningsOf(
  rows: DailyRow[],
  ctx: { robots: string[] | null; intentional: string[] },
): AiBotWarning[] {
  const chosen = new Set([...(ctx.robots ?? []), ...ctx.intentional]);
  return AI_BOT_CATALOG.filter((b) => b.group !== 'training' && !chosen.has(b.id))
    .flatMap(({ id }): AiBotWarning[] => {
      const own = rows.filter((r) => r.bot === id);
      const refusal = refusalOf(own);
      if (!refusal || refusal.visits < WARNING_MIN_REFUSED) return [];
      if (refusal.visits / sum(own, confirmedOf) < WARNING_MIN_SHARE) return [];
      return [{ bot: id, ...refusal, estimated: own.some((r) => r.estimated) }];
    })
    .sort((a, b) => b.visits - a.visits);
}

/** The bots with a confirmed visit, in the order of the catalog, without empty groups. */
function groupsOf(
  rows: DailyRow[],
  ctx: { robots: string[] | null; intentional: string[] },
): AiBotView['groups'] {
  const groups: AiBotView['groups'] = [];
  for (const { id, group } of AI_BOT_CATALOG) {
    const own = rows.filter((r) => r.bot === id);
    if (sum(own, confirmedOf) === 0) continue;
    const refusal = refusalOf(own);
    let block: AiBotLine['block'] = 'none';
    if (ctx.intentional.includes(id)) block = 'intentional';
    else if (ctx.robots?.includes(id)) block = 'robots';
    const line: AiBotLine = {
      bot: id,
      read: sum(own, (r) => r.read),
      refused: refusal?.visits ?? 0,
      refusedBy: refusal?.by ?? null,
      errors: sum(own, errorsOf),
      block,
    };
    // The catalog lists the bots of a group together.
    const last = groups.at(-1);
    if (last?.group === group) last.bots.push(line);
    else groups.push({ group, bots: [line] });
  }
  return groups;
}

// --- State ---

interface OwnedDomain {
  id: string;
  hostname: string;
  verificationStatus: string;
  verifiedAt: Date | null;
  pausedAt: Date | null;
}

/** Throws DomainNotFoundError unless the site is the owner's and not archived. */
export async function ownedDomain(ownerId: string, domainId: string): Promise<OwnedDomain> {
  const [domain] = await db
    .select({
      id: domains.id,
      hostname: domains.hostname,
      verificationStatus: domains.verificationStatus,
      verifiedAt: domains.verifiedAt,
      pausedAt: domains.pausedAt,
    })
    .from(domains)
    .where(and(eq(domains.id, domainId), eq(domains.userId, ownerId), isNull(domains.archivedAt)))
    .limit(1);
  if (!domain) throw new DomainNotFoundError();
  return domain;
}

interface Link {
  historyLoadedAt: Date | null;
  lastSyncedDay: string | null;
  hasTraffic: boolean | null;
  lastError: string | null;
  connectionStatus: string;
}

async function readLink(domainId: string): Promise<Link | null> {
  const [link] = await db
    .select({
      historyLoadedAt: cloudflareDomainLinks.historyLoadedAt,
      lastSyncedDay: cloudflareDomainLinks.lastSyncedDay,
      hasTraffic: cloudflareDomainLinks.hasTraffic,
      lastError: cloudflareDomainLinks.lastError,
      connectionStatus: cloudflareConnections.status,
    })
    .from(cloudflareDomainLinks)
    .innerJoin(cloudflareZones, eq(cloudflareZones.id, cloudflareDomainLinks.zoneRowId))
    .innerJoin(cloudflareConnections, eq(cloudflareConnections.id, cloudflareZones.connectionId))
    .where(eq(cloudflareDomainLinks.domainId, domainId))
    .limit(1);
  return link ?? null;
}

type LinkStatus = Pick<AiBotView, 'state' | 'accessLost' | 'syncError' | 'historyLoading'>;
type Status = LinkStatus & Pick<AiBotView, 'paused'>;
/** The server links a site some seconds after its verification. */
const LINK_GRACE_MS = 5 * 60 * 1000;
const NO_LOAD = { accessLost: false, syncError: false, historyLoading: false };

/** The first load runs or is about to run. The job skips a paused site. */
function isHistoryLoading(link: Link, domain: OwnedDomain): boolean {
  const canRun = !link.lastError && link.connectionStatus === 'active' && !domain.pausedAt;
  return !link.historyLoadedAt && canRun;
}

/** The state of a site with a link. Stored numbers stay on the screen after any error. */
function linkStatus(link: Link, domain: OwnedDomain, hasRows: boolean): LinkStatus {
  const revoked = link.connectionStatus !== 'active';
  const historyLoading = isHistoryLoading(link, domain);
  let state: AiBotState = 'ok';
  if (!hasRows && !link.historyLoadedAt) state = historyLoading ? 'loading' : 'load_failed';
  else if (!hasRows && link.hasTraffic === false) state = 'no_traffic';
  return {
    state,
    accessLost: revoked || link.lastError === ACCESS_LOST,
    syncError: link.lastError !== null && link.lastError !== ACCESS_LOST,
    historyLoading,
  };
}

interface Connection {
  id: string;
  status: string;
  createdAt: Date;
}

/**
 * True when a zone matches, or when the background step of a new verification still lists the
 * zones. A connect stores its zones with the connection, so it needs no time. `active` is not
 * empty.
 */
async function canStillLink(domain: OwnedDomain, active: Connection[], now: Date) {
  const { verifiedAt } = domain;
  if (verifiedAt && now.getTime() - verifiedAt.getTime() < LINK_GRACE_MS) return true;
  const createdAt = new Map(active.map((c) => [c.id, c.createdAt]));
  const zones = await db
    .select({
      rowId: cloudflareZones.id,
      name: cloudflareZones.name,
      connectionId: cloudflareZones.connectionId,
    })
    .from(cloudflareZones)
    .where(
      and(
        inArray(cloudflareZones.connectionId, [...createdAt.keys()]),
        eq(cloudflareZones.listed, true),
      ),
    );
  const usable = zones.map(({ rowId, name, connectionId }) => ({
    rowId,
    name,
    connectionCreatedAt: createdAt.get(connectionId) as Date,
  }));
  return zoneForHost(domain.hostname, usable) !== null;
}

/** The state of a site without a link. It can have rows of another source. */
async function unlinkedStatus(
  ownerId: string,
  domain: OwnedDomain,
  hasRows: boolean,
  now: Date,
): Promise<LinkStatus> {
  if (hasRows) return { state: 'ok', ...NO_LOAD };
  const connections = await db
    .select({
      id: cloudflareConnections.id,
      status: cloudflareConnections.status,
      createdAt: cloudflareConnections.createdAt,
    })
    .from(cloudflareConnections)
    .where(eq(cloudflareConnections.userId, ownerId));
  if (connections.length === 0) return { state: 'not_connected', ...NO_LOAD };
  const active = connections.filter((c) => c.status === 'active');
  if (active.length === 0) return { state: 'no_zone', ...NO_LOAD, accessLost: true };
  // The job does not link a paused site.
  const linking = !domain.pausedAt && (await canStillLink(domain, active, now));
  return { state: linking ? 'linking' : 'no_zone', ...NO_LOAD };
}

// --- View ---

function emptyView(status: Status): AiBotView {
  return {
    ...status,
    outdated: false,
    estimated: false,
    range: null,
    warnings: [],
    groups: [],
    pages: [],
    unconfirmed: 0,
  };
}

/** The rows of the source in use only: a site can have rows of two sources for one day. */
async function readDays(
  domainId: string,
  source: string,
  range: { start: string; end: string },
): Promise<DailyRow[]> {
  return db
    .select()
    .from(aiBotDaily)
    .where(
      and(
        eq(aiBotDaily.domainId, domainId),
        eq(aiBotDaily.source, source),
        gte(aiBotDaily.date, range.start),
        lte(aiBotDaily.date, range.end),
      ),
    );
}

/** The newest stored day of a source. The rows are few: a first load stores at most 30 days. */
async function newestDay(domainId: string, source: string): Promise<string | null> {
  const rows = await db
    .select({ date: aiBotDaily.date })
    .from(aiBotDaily)
    .where(and(eq(aiBotDaily.domainId, domainId), eq(aiBotDaily.source, source)));
  return rows.reduce<string | null>((max, { date }) => (max && max > date ? max : date), null);
}

/**
 * The last day of the numbers. A first load has no last synced day: the range ends on the
 * newest day that it loads, or on the newest stored day when it stopped.
 */
async function rangeEnd(
  domain: OwnedDomain,
  link: Link | null,
  source: string | undefined,
  now: Date,
): Promise<string> {
  if (link?.lastSyncedDay) return link.lastSyncedDay;
  const stopped = link && !link.historyLoadedAt && !isHistoryLoading(link, domain);
  const stored = stopped && source ? await newestDay(domain.id, source) : null;
  return stored ?? lastSettledDay(now);
}

/**
 * The view of a site: 28 days that end on the last synced day, see `rangeEnd`.
 * Throws DomainNotFoundError for an archived site or the site of another owner.
 */
export async function getAiBotView(
  ownerId: string,
  domainId: string,
  now: Date = new Date(),
): Promise<AiBotView> {
  const domain = await ownedDomain(ownerId, domainId);
  const paused = domain.pausedAt !== null;
  if (domain.verificationStatus !== 'verified') {
    return emptyView({ state: 'unverified', ...NO_LOAD, paused });
  }
  const [link, [site]] = await Promise.all([
    readLink(domain.id),
    db.select().from(aiBotSites).where(eq(aiBotSites.domainId, domain.id)).limit(1),
  ]);
  const end = await rangeEnd(domain, link, site?.source, now);
  const range = { start: addDays(end, 1 - SCREEN_DAYS), end };
  const rows = site ? await readDays(domain.id, site.source, range) : [];

  const linkState = link
    ? linkStatus(link, domain, rows.length > 0)
    : await unlinkedStatus(ownerId, domain, rows.length > 0, now);
  const status: Status = { ...linkState, paused };
  if (status.state !== 'ok') return emptyView(status);

  // At most 3 queries at once: the pool is shared with the whole server.
  const [blocks, pages] = await Promise.all([
    db
      .select({ bot: aiBotIntentionalBlocks.bot })
      .from(aiBotIntentionalBlocks)
      .where(eq(aiBotIntentionalBlocks.domainId, domain.id)),
    site
      ? loadFixFirst(ownerId, domain.hostname, {
          domainId: domain.id,
          source: site.source,
          range,
        })
      : [],
  ]);
  const ctx = {
    robots: site?.robotsCheckedAt ? site.robotsBlockedBots : null,
    intentional: blocks.map((b) => b.bot),
  };
  const warningStart = addDays(end, 1 - WARNING_DAYS);
  return {
    ...status,
    // One more day: before the run of a normal night the newest day is not loaded yet.
    outdated: end < addDays(lastSettledDay(now), -1),
    estimated: rows.some((r) => r.estimated),
    range,
    warnings: warningsOf(
      rows.filter((r) => r.date >= warningStart),
      ctx,
    ),
    groups: groupsOf(rows, ctx),
    pages,
    unconfirmed: sum(rows, (r) => r.unconfirmed),
  };
}

/**
 * Marks a bot as blocked on purpose, or takes the mark away. A second call changes nothing.
 * Throws UnknownBotError for an id outside the catalog, and DomainNotFoundError as the view.
 */
export async function setIntentionalBlock(
  ownerId: string,
  domainId: string,
  bot: string,
  actorId: string,
  on: boolean,
): Promise<void> {
  const domain = await ownedDomain(ownerId, domainId);
  if (!botById(bot)) throw new UnknownBotError();
  if (on) {
    await db
      .insert(aiBotIntentionalBlocks)
      .values({ domainId: domain.id, bot, createdBy: actorId })
      .onConflictDoNothing({
        target: [aiBotIntentionalBlocks.domainId, aiBotIntentionalBlocks.bot],
      });
    return;
  }
  await db
    .delete(aiBotIntentionalBlocks)
    .where(
      and(eq(aiBotIntentionalBlocks.domainId, domain.id), eq(aiBotIntentionalBlocks.bot, bot)),
    );
}
