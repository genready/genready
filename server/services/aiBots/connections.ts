/**
 * The Cloudflare approvals of a user: zones, the link of each site to one zone, and the
 * disconnect. The tokens are in connectionTokens.ts.
 *
 * Locks: a save, a zone and link refresh and a disconnect first lock all connection rows of the
 * user (`lockConnections`), then link rows. A token refresh locks one connection row. The sync
 * job writes a day under a share lock on the domain row, then the lock on the link row. These
 * paths cannot deadlock with each other, and the day write cannot deadlock with the delete of
 * a domain, which locks the domain and then its link. The only network call under a lock is
 * the token refresh.
 *
 * Two paths can still deadlock with these. Postgres then ends one side, and nothing is half
 * done:
 * - An account deletion: the cascade can lock links before connections (against a save, a
 *   refresh or a disconnect of that user) and links before domains (against a day write).
 * - The hourly cleanup (cleanupAiBots.ts): one statement of `purgeLostAiBots` or
 *   `markLostAiBots` locks the link, day or site rows of many users in any order (against a
 *   link refresh, a disconnect or a day write).
 *
 * Unlike Search Console, a revoked approval keeps its zones, links and visit rows.
 */
import { createHash } from 'node:crypto';
import { and, asc, eq, inArray, isNotNull, isNull, notInArray, sql } from 'drizzle-orm';
import { db } from '../../db';
import { decryptSecret, encryptSecret } from '../../lib/crypto';
import { createLogger } from '../../utils/logger';
import {
  aiBotDaily,
  aiBotPageDaily,
  aiBotSites,
  cloudflareConnections,
  cloudflareDomainLinks,
  cloudflareZones,
} from '@shared/schemas/aiBots';
import type { CloudflareConnectionView } from '@shared/aiBotTypes';
import { domains } from '@shared/schemas/domains';
import {
  BROWSER_READ,
  cloudflareState,
  listZones,
  readIdentity,
  revokeToken,
  type CfZone,
  type ReadOptions,
  type TokenSet,
} from './cloudflareClient';
import {
  CloudflareConnectionNotFoundError,
  TOKEN_KEY,
  errorLabel,
  forgetToken,
  newestTokenEnc,
  storing,
  withCloudflareToken,
} from './connectionTokens';
import { zoneForHost, type MatchZone } from './zoneMatch';

// Log lines hold ids and error labels only, never a token or an error text.
const log = createLogger('aiBotConnections');

const LABEL_LENGTH = 320;
const PLAN_LENGTH = 64;
export const SOURCE = 'cloudflare';
/** The link error of a zone that Cloudflare does not list any more. Only a refresh clears it. */
export const ZONE_MISSING = 'zone_missing';
/** The link error of a refused access. The sync job stores it, a new approval clears it. */
export const ACCESS_LOST = 'access_lost';

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// --- Save ---

/**
 * The identity of an approval: the login and a hash of the accounts it covers. An approval of
 * other accounts by the same login is another connection. A hash, because the column has a
 * unique index and a login can have hundreds of accounts.
 */
function cfUserIdOf(sub: string, zones: CfZone[]): string {
  const accountIds = [...new Set(zones.map((z) => z.accountId))].sort();
  return `${sub}:${createHash('sha256').update(accountIds.join(',')).digest('hex')}`;
}

function labelOf(zones: CfZone[]): string {
  const names = [...new Set(zones.map((z) => z.accountName))].join(', ');
  return names.slice(0, LABEL_LENGTH) || 'Cloudflare';
}

/** What the write of an approval did, also when its commit failed. */
interface SaveAttempt {
  /** The connection whose approval the new one replaces, with its newest token (encrypted). */
  replaced: { id: string; tokenEnc: string } | null;
}

/** Writes the approval with its zones, all or nothing. Returns the connection id. */
async function writeApproval(userId: string, t: TokenSet, attempt: SaveAttempt): Promise<string> {
  const { refreshToken } = t;
  if (!refreshToken) throw new Error('Cloudflare sent no refresh token');
  const { sub } = await readIdentity(t.accessToken, BROWSER_READ);
  const zones = await listZones(t.accessToken, BROWSER_READ);
  const cfUserId = cfUserIdOf(sub, zones);
  const values = {
    label: labelOf(zones),
    refreshTokenEnc: encryptSecret(refreshToken, TOKEN_KEY),
    status: 'active',
    lastError: null,
    updatedAt: new Date(),
  };
  return storing(() =>
    db.transaction(async (tx) => {
      const old = (await lockConnections(tx, userId)).find((c) => c.cfUserId === cfUserId);
      // Read under the lock: no refresh runs now, and the memory can hold a newer token.
      if (old) {
        attempt.replaced = { id: old.id, tokenEnc: newestTokenEnc(old.id, old.refreshTokenEnc) };
      }
      const [row] = await tx
        .insert(cloudflareConnections)
        .values({ userId, cfUserId, ...values })
        .onConflictDoUpdate({
          target: [cloudflareConnections.userId, cloudflareConnections.cfUserId],
          set: values,
        })
        .returning({ id: cloudflareConnections.id });
      // Stored here too: a disconnect before the next listing can then move links to them.
      if (zones.length > 0) await writeZones(tx, userId, row.id, zones);
      if (old) await clearLostAccess(tx, row.id);
      return row.id;
    }),
  );
}

/** After a new approval of a connection: its sites have access again. */
async function clearLostAccess(tx: Tx, connectionId: string): Promise<void> {
  const zones = await tx
    .select({ id: cloudflareZones.id })
    .from(cloudflareZones)
    .where(eq(cloudflareZones.connectionId, connectionId));
  if (zones.length === 0) return;
  await tx
    .update(cloudflareDomainLinks)
    .set({ lastError: null, updatedAt: new Date() })
    .where(
      and(
        inArray(
          cloudflareDomainLinks.zoneRowId,
          zones.map((z) => z.id),
        ),
        eq(cloudflareDomainLinks.lastError, ACCESS_LOST),
      ),
    );
}

function isToken(tokenEnc: string, refreshToken: string): boolean {
  try {
    return decryptSecret(tokenEnc, TOKEN_KEY) === refreshToken;
  } catch {
    // Written with another key, so it is not the new approval.
    return false;
  }
}

/** The connection that holds the approval, or null. */
async function connectionOf(userId: string, { refreshToken }: TokenSet): Promise<string | null> {
  if (!refreshToken) return null;
  const rows = await db
    .select({
      id: cloudflareConnections.id,
      refreshTokenEnc: cloudflareConnections.refreshTokenEnc,
    })
    .from(cloudflareConnections)
    .where(eq(cloudflareConnections.userId, userId));
  return rows.find((r) => isToken(r.refreshTokenEnc, refreshToken))?.id ?? null;
}

/**
 * After a write that threw. Returns the connection id when only the answer of the commit was
 * lost. An approval that is not stored is revoked, so it does not stay open at Cloudflare, and
 * the error goes on. When nobody can tell if it is stored it stays open, because a revoke could
 * end a stored one.
 */
async function recoverSave(userId: string, t: TokenSet, cause: unknown): Promise<string> {
  let id: string | null;
  try {
    id = await connectionOf(userId, t);
  } catch (err) {
    log.error({ userId, err: errorLabel(err) }, 'Cloudflare approval not checked, not revoked');
    throw cause;
  }
  if (id) return id;
  // Not awaited: a browser waits. It never throws.
  void revokeToken(t.refreshToken ?? t.accessToken);
  throw cause;
}

/**
 * Stores an approval and its zones, or updates the connection when the same login approves the
 * same accounts again. That makes a revoked connection active again, and the approval that it
 * replaces is revoked at Cloudflare, best effort. When this throws, the new approval is not
 * stored and is revoked: see `recoverSave`. Returns the connection id.
 */
export async function saveCloudflareConnection(userId: string, t: TokenSet): Promise<string> {
  const attempt: SaveAttempt = { replaced: null };
  let id: string;
  try {
    id = await writeApproval(userId, t, attempt);
  } catch (err) {
    id = await recoverSave(userId, t, err);
  }
  forgetToken(id);
  // Not awaited: the approval is stored and a browser waits. It never throws.
  if (attempt.replaced) void revokeStored(attempt.replaced.id, attempt.replaced.tokenEnc);
  return id;
}

/** Revokes a stored refresh token at Cloudflare, best effort. This ends only its own approval. */
async function revokeStored(connectionId: string, tokenEnc: string): Promise<void> {
  try {
    await revokeToken(decryptSecret(tokenEnc, TOKEN_KEY));
  } catch (err) {
    log.warn({ connectionId, err: errorLabel(err) }, 'Cloudflare revoke skipped');
  }
}

// --- Zones and links ---

interface LockedConnection {
  id: string;
  cfUserId: string;
  status: string;
  refreshTokenEnc: string;
  createdAt: Date;
}

/** Locks all connections of the user until the end of the transaction, always in one order. */
async function lockConnections(tx: Tx, userId: string): Promise<LockedConnection[]> {
  return tx
    .select({
      id: cloudflareConnections.id,
      cfUserId: cloudflareConnections.cfUserId,
      status: cloudflareConnections.status,
      refreshTokenEnc: cloudflareConnections.refreshTokenEnc,
      createdAt: cloudflareConnections.createdAt,
    })
    .from(cloudflareConnections)
    .where(eq(cloudflareConnections.userId, userId))
    .orderBy(asc(cloudflareConnections.id))
    .for('update');
}

interface UsableZone extends MatchZone {
  connectionId: string;
}

/** The listed zones of the active connections among `connections`: the ones a link can use. */
async function usableZones(
  executor: typeof db | Tx,
  connections: Pick<LockedConnection, 'id' | 'status' | 'createdAt'>[],
): Promise<UsableZone[]> {
  const createdAt = new Map(
    connections.filter((c) => c.status === 'active').map((c) => [c.id, c.createdAt]),
  );
  if (createdAt.size === 0) return [];
  const rows = await executor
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
  return rows.map(({ rowId, name, connectionId }) => ({
    rowId,
    name,
    connectionId,
    connectionCreatedAt: createdAt.get(connectionId) as Date,
  }));
}

/** Points a link at another zone of the same site. The rows and the loaded history stay. */
async function moveLink(tx: Tx, domainId: string, zoneRowId: string): Promise<void> {
  await tx
    .update(cloudflareDomainLinks)
    .set({ zoneRowId, lastError: null, updatedAt: new Date() })
    .where(eq(cloudflareDomainLinks.domainId, domainId));
}

/**
 * Writes the listed zones of a connection. A zone that is gone stays with `listed = false`.
 * The caller holds the lock on the connections, and `listed` is not empty.
 */
async function writeZones(
  tx: Tx,
  userId: string,
  connectionId: string,
  listed: CfZone[],
): Promise<void> {
  // One row per zone: a zone can be on two pages when the list changes between the calls.
  const zones = [...new Map(listed.map((z) => [z.zoneId, z])).values()];
  const now = new Date();
  await tx
    .insert(cloudflareZones)
    .values(
      zones.map((zone) => ({
        connectionId,
        userId,
        zoneId: zone.zoneId,
        name: zone.name,
        plan: zone.plan?.slice(0, PLAN_LENGTH) ?? null,
        listed: true,
        updatedAt: now,
      })),
    )
    .onConflictDoUpdate({
      target: [cloudflareZones.connectionId, cloudflareZones.zoneId],
      set: { name: sql`excluded.name`, plan: sql`excluded.plan`, listed: true, updatedAt: now },
    });
  await tx
    .update(cloudflareZones)
    .set({ listed: false, updatedAt: now })
    .where(
      and(
        eq(cloudflareZones.connectionId, connectionId),
        eq(cloudflareZones.listed, true),
        notInArray(
          cloudflareZones.zoneId,
          zones.map((z) => z.zoneId),
        ),
      ),
    );
}

/** Clears the error of a connection, unless it is revoked. */
async function clearError(executor: typeof db | Tx, connectionId: string): Promise<void> {
  await executor
    .update(cloudflareConnections)
    .set({ lastError: null, updatedAt: new Date() })
    .where(
      and(eq(cloudflareConnections.id, connectionId), eq(cloudflareConnections.status, 'active')),
    );
}

/**
 * Stores what Cloudflare listed for a connection. An empty answer changes no zone: for a
 * connection with stored zones it is more likely a fault of Cloudflare than a real change.
 * Without stored zones it is a good answer, so an old error goes.
 */
async function storeZones(userId: string, connectionId: string, listed: CfZone[]): Promise<void> {
  if (listed.length === 0) {
    log.info({ connectionId }, 'Cloudflare listed no zones, nothing changed');
    const [stored] = await db
      .select({ id: cloudflareZones.id })
      .from(cloudflareZones)
      .where(eq(cloudflareZones.connectionId, connectionId))
      .limit(1);
    if (!stored) await clearError(db, connectionId);
    return;
  }
  await db.transaction(async (tx) => {
    const own = (await lockConnections(tx, userId)).find((c) => c.id === connectionId);
    if (own?.status !== 'active') return;
    await writeZones(tx, userId, connectionId, listed);
    await clearError(tx, connectionId);
  });
}

/** Lists and stores the zones of one connection. A failure is written on it and does not throw. */
async function syncZones(
  userId: string,
  connectionId: string,
  options?: ReadOptions,
): Promise<void> {
  try {
    const listed = await withCloudflareToken(connectionId, (token) => listZones(token, options));
    await storeZones(userId, connectionId, listed);
  } catch (err) {
    log.warn({ connectionId, err: errorLabel(err) }, 'listing Cloudflare zones failed');
    // A revoked connection has its own text already.
    await db
      .update(cloudflareConnections)
      .set({ lastError: 'Cloudflare could not list the zones.', updatedAt: new Date() })
      .where(
        and(eq(cloudflareConnections.id, connectionId), eq(cloudflareConnections.status, 'active')),
      );
  }
}

interface CurrentLink {
  domainId: string;
  lastError: string | null;
  connectionId: string;
  zoneRowId: string;
}

/**
 * The same zone under the next older connection, and after the oldest one under the newest. So
 * the runs try each connection in turn, and one that works is always reached. Without another
 * connection it is `current`.
 */
function nextCopy(current: UsableZone, usable: UsableZone[]): UsableZone {
  const copies = usable
    .filter((z) => z.name === current.name)
    .filter((z) => z === current || z.connectionId !== current.connectionId)
    .sort(
      (a, b) =>
        b.connectionCreatedAt.getTime() - a.connectionCreatedAt.getTime() ||
        (a.rowId < b.rowId ? -1 : 1),
    );
  return copies[(copies.indexOf(current) + 1) % copies.length];
}

/**
 * Keeps an existing link right: the closest usable zone wins. A link moves to another copy of
 * its zone (the same name under a second connection) only when it lost the access: a login can
 * lose its role on a zone while Cloudflare still lists it or lists nothing. If the copy has no
 * access either, the next run tries again.
 */
async function updateLink(
  tx: Tx,
  link: CurrentLink,
  hostname: string,
  usable: UsableZone[],
  activeIds: Set<string>,
): Promise<void> {
  const current = usable.find((z) => z.rowId === link.zoneRowId);
  const closestId = zoneForHost(hostname, usable);
  const closest = usable.find((z) => z.rowId === closestId);
  const copy = current && link.lastError === ACCESS_LOST ? nextCopy(current, usable) : current;
  if (closest && closest.name !== current?.name) {
    await moveLink(tx, link.domainId, closest.rowId);
  } else if (copy && copy !== current) {
    await moveLink(tx, link.domainId, copy.rowId);
  } else if (current) {
    if (link.lastError === ZONE_MISSING) await setLinkError(tx, link.domainId, null);
  } else if (activeIds.has(link.connectionId) && link.lastError !== ZONE_MISSING) {
    // Under a revoked connection the zone is not known to be missing: the link stays as it is.
    await setLinkError(tx, link.domainId, ZONE_MISSING);
  }
}

async function setLinkError(tx: Tx, domainId: string, lastError: string | null): Promise<void> {
  await tx
    .update(cloudflareDomainLinks)
    .set({ lastError, updatedAt: new Date() })
    .where(eq(cloudflareDomainLinks.domainId, domainId));
}

/** Links a site to a zone. Cloudflare becomes its source, also when it was WordPress. */
async function createLink(tx: Tx, domainId: string, zoneRowId: string): Promise<void> {
  const now = new Date();
  await tx.insert(cloudflareDomainLinks).values({ domainId, zoneRowId, updatedAt: now });
  await tx
    .insert(aiBotSites)
    .values({ domainId, source: SOURCE, updatedAt: now })
    .onConflictDoUpdate({
      target: aiBotSites.domainId,
      set: { source: SOURCE, updatedAt: now },
    });
}

/**
 * Lists the zones of every active connection, then links each verified, live and not paused
 * site without a link to its closest zone, and keeps the existing links of these sites right.
 * No link is deleted here. A failing connection keeps its zones and does not stop the others.
 */
export async function refreshZonesAndLinks(userId: string, options?: ReadOptions): Promise<void> {
  const active = await db
    .select({ id: cloudflareConnections.id })
    .from(cloudflareConnections)
    .where(
      and(eq(cloudflareConnections.userId, userId), eq(cloudflareConnections.status, 'active')),
    );
  for (const { id } of active) await syncZones(userId, id, options);

  await db.transaction(async (tx) => {
    const connections = await lockConnections(tx, userId);
    const activeIds = new Set(connections.filter((c) => c.status === 'active').map((c) => c.id));
    const usable = await usableZones(tx, connections);
    const sites = await tx
      .select({ id: domains.id, hostname: domains.hostname })
      .from(domains)
      .where(
        and(
          eq(domains.userId, userId),
          eq(domains.verificationStatus, 'verified'),
          isNull(domains.archivedAt),
          isNull(domains.pausedAt),
        ),
      );
    const links: CurrentLink[] = await tx
      .select({
        domainId: cloudflareDomainLinks.domainId,
        lastError: cloudflareDomainLinks.lastError,
        connectionId: cloudflareZones.connectionId,
        zoneRowId: cloudflareZones.id,
      })
      .from(cloudflareDomainLinks)
      .innerJoin(cloudflareZones, eq(cloudflareDomainLinks.zoneRowId, cloudflareZones.id))
      .where(eq(cloudflareZones.userId, userId));
    const linkOf = new Map(links.map((l) => [l.domainId, l]));

    for (const site of sites) {
      const link = linkOf.get(site.id);
      const zone = link ? null : zoneForHost(site.hostname, usable);
      if (link) await updateLink(tx, link, site.hostname, usable, activeIds);
      else if (zone) await createLink(tx, site.id, zone);
    }
  });
}

/** What one connection covers. */
export interface ConnectionSites {
  /** The zones that Cloudflare lists for it. */
  zones: number;
  /** The verified and live sites that are linked through it. */
  linked: number;
  /** The sites that one of its zones covers too, but another connection links and can read. */
  already: number;
  /** The verified and live sites that one of its zones covers and that are paused. */
  paused: number;
}

/** Call it after `refreshZonesAndLinks`, which stores the zones and makes the links. */
export async function connectionSites(
  userId: string,
  connectionId: string,
): Promise<ConnectionSites> {
  const own = await db
    .select({
      id: cloudflareConnections.id,
      status: cloudflareConnections.status,
      createdAt: cloudflareConnections.createdAt,
    })
    .from(cloudflareConnections)
    .where(
      and(eq(cloudflareConnections.id, connectionId), eq(cloudflareConnections.userId, userId)),
    );
  const zones = await usableZones(db, own);
  const live = and(
    eq(domains.userId, userId),
    eq(domains.verificationStatus, 'verified'),
    isNull(domains.archivedAt),
  );
  const pausedSites = await db
    .select({ hostname: domains.hostname })
    .from(domains)
    .where(and(live, isNotNull(domains.pausedAt)));
  const sites = await db
    .select({
      hostname: domains.hostname,
      lastError: cloudflareDomainLinks.lastError,
      zoneRowId: cloudflareZones.id,
      connectionId: cloudflareConnections.id,
      connectionStatus: cloudflareConnections.status,
    })
    .from(domains)
    .innerJoin(cloudflareDomainLinks, eq(cloudflareDomainLinks.domainId, domains.id))
    .innerJoin(cloudflareZones, eq(cloudflareZones.id, cloudflareDomainLinks.zoneRowId))
    .innerJoin(cloudflareConnections, eq(cloudflareConnections.id, cloudflareZones.connectionId))
    .where(live);
  const ownZones = new Set(zones.map((z) => z.rowId));
  const elsewhere = sites.filter(
    (s) =>
      s.connectionId !== connectionId &&
      s.connectionStatus === 'active' &&
      s.lastError !== ACCESS_LOST,
  );
  const isCovered = (s: { hostname: string }) => zoneForHost(s.hostname, zones) !== null;
  return {
    zones: zones.length,
    linked: sites.filter((s) => ownZones.has(s.zoneRowId)).length,
    already: elsewhere.filter(isCovered).length,
    paused: pausedSites.filter(isCovered).length,
  };
}

// --- View ---

/** The user's connections with their zones: the listed ones, and any that a site still uses. */
export async function listCloudflareConnections(
  userId: string,
): Promise<CloudflareConnectionView[]> {
  const connections = await db
    .select({
      id: cloudflareConnections.id,
      label: cloudflareConnections.label,
      status: cloudflareConnections.status,
    })
    .from(cloudflareConnections)
    .where(eq(cloudflareConnections.userId, userId))
    .orderBy(asc(cloudflareConnections.createdAt), asc(cloudflareConnections.id));
  if (connections.length === 0) return [];

  const zones = await db
    .select({
      id: cloudflareZones.id,
      connectionId: cloudflareZones.connectionId,
      name: cloudflareZones.name,
      listed: cloudflareZones.listed,
    })
    .from(cloudflareZones)
    .where(eq(cloudflareZones.userId, userId));
  const links = await db
    .select({
      domainId: cloudflareDomainLinks.domainId,
      zoneRowId: cloudflareDomainLinks.zoneRowId,
    })
    .from(cloudflareDomainLinks)
    .innerJoin(domains, eq(cloudflareDomainLinks.domainId, domains.id))
    .where(eq(domains.userId, userId));

  return connections.map((c) => ({
    id: c.id,
    label: c.label,
    status: c.status === 'active' ? 'active' : 'revoked',
    zones: zones
      .filter((z) => z.connectionId === c.id)
      .map((z) => ({
        name: z.name,
        listed: z.listed,
        domainIds: links.filter((l) => l.zoneRowId === z.id).map((l) => l.domainId),
      }))
      .filter((z) => z.listed || z.domainIds.length > 0)
      .sort((a, b) => (a.name < b.name ? -1 : 1))
      .map(({ name, domainIds }) => ({ name, domainIds })),
  }));
}

// --- Disconnect ---

/**
 * Moves each link of the connection to a zone of another active connection that covers the
 * site, or deletes it with its Cloudflare rows. The link rows are locked first, in the order of
 * the domain ids: a sync write that runs now ends before this and its rows are deleted, a later
 * one finds no link and writes nothing.
 */
async function releaseLinks(
  tx: Tx,
  connectionId: string,
  others: LockedConnection[],
): Promise<void> {
  const zones = await tx
    .select({ id: cloudflareZones.id })
    .from(cloudflareZones)
    .where(eq(cloudflareZones.connectionId, connectionId));
  if (zones.length === 0) return;
  const links = await tx
    .select({
      domainId: cloudflareDomainLinks.domainId,
      zoneRowId: cloudflareDomainLinks.zoneRowId,
    })
    .from(cloudflareDomainLinks)
    .where(
      inArray(
        cloudflareDomainLinks.zoneRowId,
        zones.map((z) => z.id),
      ),
    )
    .orderBy(asc(cloudflareDomainLinks.domainId))
    .for('update');
  if (links.length === 0) return;
  // Not a join above: that would lock the domain rows too, after the link rows.
  const sites = await tx
    .select({ id: domains.id, hostname: domains.hostname })
    .from(domains)
    .where(
      inArray(
        domains.id,
        links.map((l) => l.domainId),
      ),
    );
  const hostnameOf = new Map(sites.map((d) => [d.id, d.hostname]));

  const remaining = await usableZones(tx, others);
  const dropped: string[] = [];
  for (const link of links) {
    const next = zoneForHost(hostnameOf.get(link.domainId) as string, remaining);
    if (next) await moveLink(tx, link.domainId, next);
    else dropped.push(link.domainId);
  }
  if (dropped.length === 0) return;
  await tx.delete(cloudflareDomainLinks).where(inArray(cloudflareDomainLinks.domainId, dropped));
  for (const table of [aiBotDaily, aiBotPageDaily]) {
    await tx.delete(table).where(and(inArray(table.domainId, dropped), eq(table.source, SOURCE)));
  }
}

/**
 * Removes a connection of the user with its zones, links and Cloudflare rows. After it returns
 * no running sync can write rows for its sites. The token is always revoked at Cloudflare: a
 * revoke ends only this approval, not another one of the same login. It comes last, best
 * effort: only then is the token sure to be the newest one.
 * Throws CloudflareConnectionNotFoundError for an unknown id or the id of another user.
 */
export async function disconnectCloudflare(userId: string, connectionId: string): Promise<void> {
  const removed = await db.transaction(async (tx) => {
    const connections = await lockConnections(tx, userId);
    const own = connections.find((c) => c.id === connectionId);
    if (!own) throw new CloudflareConnectionNotFoundError();
    await releaseLinks(
      tx,
      connectionId,
      connections.filter((c) => c !== own),
    );
    await tx.delete(cloudflareConnections).where(eq(cloudflareConnections.id, connectionId));
    return own;
  });
  const tokenEnc = newestTokenEnc(connectionId, removed.refreshTokenEnc);
  forgetToken(connectionId);

  await revokeStored(connectionId, tokenEnc);
}

/**
 * Before an account deletion: ends the user's active approvals at Cloudflare, best effort. The
 * rows become `revoked` under the lock, so a refresh that ran has stored its token and no
 * refresh can follow. The rows go with the user. It throws when the lock does not come in time.
 * It runs also while the switch is off, because the privacy policy promises it. Without a
 * Cloudflare client it does nothing.
 */
export async function revokeAllApprovals(userId: string): Promise<void> {
  if (cloudflareState() === 'not_configured') return;
  const ended = await db.transaction(async (tx) => {
    // Half of the time that the deletion waits, so a waiting lock ends before the row delete.
    await tx.execute(sql`SET LOCAL statement_timeout = '5s'`);
    const active = (await lockConnections(tx, userId)).filter((c) => c.status === 'active');
    if (active.length === 0) return [];
    await tx
      .update(cloudflareConnections)
      .set({ status: 'revoked', updatedAt: new Date() })
      .where(
        inArray(
          cloudflareConnections.id,
          active.map((c) => c.id),
        ),
      );
    return active;
  });
  await Promise.all(
    ended.map((c) => {
      const tokenEnc = newestTokenEnc(c.id, c.refreshTokenEnc);
      forgetToken(c.id);
      return revokeStored(c.id, tokenEnc);
    }),
  );
}
