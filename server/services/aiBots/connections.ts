/**
 * The Cloudflare approvals of a user: zones, the link of each site to one zone, and the
 * disconnect. The tokens are in connectionTokens.ts.
 *
 * Locks: a zone and link refresh and a disconnect first lock all connection rows of the user
 * (`lockConnections`), then link rows. A token refresh locks one connection row. The sync job
 * writes a day under a share lock on the domain row, then the lock on the link row. These four
 * paths cannot deadlock with each other, and the day write cannot deadlock with the delete of
 * a domain, which locks the domain and then its link. Not covered: an account deletion can
 * lock links before connections, so it can deadlock with a refresh or a disconnect of the same
 * user. Postgres then ends one of the two. The only network call under a lock is the token
 * refresh.
 *
 * Unlike Search Console, a revoked approval keeps its zones, links and visit rows.
 */
import { createHash } from 'node:crypto';
import { and, asc, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm';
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
import { domains } from '@shared/schemas/domains';
import {
  listZones,
  readIdentity,
  revokeToken,
  type CfZone,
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

/**
 * Stores an approval, or updates the connection when the same login approves the same
 * accounts again. That makes a revoked connection active again. Returns the connection id.
 */
export async function saveCloudflareConnection(userId: string, t: TokenSet): Promise<string> {
  if (!t.refreshToken) throw new Error('Cloudflare sent no refresh token');
  const { sub } = await readIdentity(t.accessToken);
  const zones = await listZones(t.accessToken);
  const values = {
    label: labelOf(zones),
    refreshTokenEnc: encryptSecret(t.refreshToken, TOKEN_KEY),
    status: 'active',
    lastError: null,
    updatedAt: new Date(),
  };
  const [row] = await storing(() =>
    db
      .insert(cloudflareConnections)
      .values({ userId, cfUserId: cfUserIdOf(sub, zones), ...values })
      .onConflictDoUpdate({
        target: [cloudflareConnections.userId, cloudflareConnections.cfUserId],
        set: values,
      })
      .returning({ id: cloudflareConnections.id }),
  );
  forgetToken(row.id);
  return row.id;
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

/** The listed zones of the active connections among `connections`: the ones a link can use. */
async function usableZones(tx: Tx, connections: LockedConnection[]): Promise<MatchZone[]> {
  const createdAt = new Map(
    connections.filter((c) => c.status === 'active').map((c) => [c.id, c.createdAt]),
  );
  if (createdAt.size === 0) return [];
  const rows = await tx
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
    connectionCreatedAt: createdAt.get(connectionId) as Date,
  }));
}

/** Another copy of the zone: the same name. The oldest connection wins. */
function sameZone(name: string, zones: MatchZone[]): string | null {
  return zoneForHost(
    name,
    zones.filter((z) => z.name === name),
  );
}

/** Points a link at another copy of its zone. The rows and the loaded history stay. */
async function moveLink(tx: Tx, domainId: string, zoneRowId: string): Promise<void> {
  await tx
    .update(cloudflareDomainLinks)
    .set({ zoneRowId, lastError: null, updatedAt: new Date() })
    .where(eq(cloudflareDomainLinks.domainId, domainId));
}

/**
 * Stores the zones Cloudflare listed for a connection. A zone that is gone stays with
 * `listed = false`. An empty answer changes nothing: for a connection with stored zones it is
 * more likely a fault of Cloudflare than a real change.
 */
async function storeZones(userId: string, connectionId: string, listed: CfZone[]): Promise<void> {
  if (listed.length === 0) {
    log.info({ connectionId }, 'Cloudflare listed no zones, nothing changed');
    return;
  }
  // One row per zone: a zone can be on two pages when the list changes between the calls.
  const zones = [...new Map(listed.map((z) => [z.zoneId, z])).values()];
  await db.transaction(async (tx) => {
    const own = (await lockConnections(tx, userId)).find((c) => c.id === connectionId);
    if (own?.status !== 'active') return;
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
    await tx
      .update(cloudflareConnections)
      .set({ lastError: null, updatedAt: now })
      .where(eq(cloudflareConnections.id, connectionId));
  });
}

/** Lists and stores the zones of one connection. A failure is written on it and does not throw. */
async function syncZones(userId: string, connectionId: string): Promise<void> {
  try {
    await storeZones(userId, connectionId, await withCloudflareToken(connectionId, listZones));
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
  zoneName: string;
}

/**
 * Keeps an existing link right. It moves only when its zone is of no use any more and an
 * active connection lists a zone with the same name.
 */
async function updateLink(
  tx: Tx,
  link: CurrentLink,
  usable: MatchZone[],
  activeIds: Set<string>,
): Promise<void> {
  if (usable.some((z) => z.rowId === link.zoneRowId)) {
    if (link.lastError === ZONE_MISSING) await setLinkError(tx, link.domainId, null);
    return;
  }
  const copy = sameZone(link.zoneName, usable);
  if (copy) await moveLink(tx, link.domainId, copy);
  // Under a revoked connection the zone is not known to be missing: the link stays as it is.
  else if (activeIds.has(link.connectionId) && link.lastError !== ZONE_MISSING) {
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
 * Returns the number of usable zones and of these sites that have a link.
 */
export async function refreshZonesAndLinks(
  userId: string,
): Promise<{ zones: number; linked: number }> {
  const active = await db
    .select({ id: cloudflareConnections.id })
    .from(cloudflareConnections)
    .where(
      and(eq(cloudflareConnections.userId, userId), eq(cloudflareConnections.status, 'active')),
    );
  for (const { id } of active) await syncZones(userId, id);

  return db.transaction(async (tx) => {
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
        zoneName: cloudflareZones.name,
      })
      .from(cloudflareDomainLinks)
      .innerJoin(cloudflareZones, eq(cloudflareDomainLinks.zoneRowId, cloudflareZones.id))
      .where(eq(cloudflareZones.userId, userId));
    const linkOf = new Map(links.map((l) => [l.domainId, l]));

    let linked = 0;
    for (const site of sites) {
      const link = linkOf.get(site.id);
      const zone = link ? null : zoneForHost(site.hostname, usable);
      if (link) await updateLink(tx, link, usable, activeIds);
      else if (zone) await createLink(tx, site.id, zone);
      if (link || zone) linked++;
    }
    return { zones: usable.length, linked };
  });
}

// --- View ---

export interface CloudflareConnectionView {
  id: string;
  label: string;
  status: 'active' | 'revoked';
  zones: { name: string; domainIds: string[] }[];
}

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
 * True when an active connection of any user has the same Cloudflare login. A revoke could end
 * that approval too. Only this yes or no leaves the function.
 */
async function loginStillInUse(cfUserId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: cloudflareConnections.id })
    .from(cloudflareConnections)
    .where(
      and(
        eq(sql`split_part(${cloudflareConnections.cfUserId}, ':', 1)`, cfUserId.split(':')[0]),
        eq(cloudflareConnections.status, 'active'),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/**
 * Moves each link of the connection to another active connection with the same zone, or
 * deletes it with its Cloudflare rows. The link rows are locked first: a sync write that runs
 * now ends before this and its rows are deleted, a later one finds no link and writes nothing.
 */
async function releaseLinks(
  tx: Tx,
  connectionId: string,
  others: LockedConnection[],
): Promise<void> {
  const zones = await tx
    .select({ id: cloudflareZones.id, name: cloudflareZones.name })
    .from(cloudflareZones)
    .where(eq(cloudflareZones.connectionId, connectionId));
  if (zones.length === 0) return;
  const zoneName = new Map(zones.map((z) => [z.id, z.name]));
  const links = await tx
    .select({
      domainId: cloudflareDomainLinks.domainId,
      zoneRowId: cloudflareDomainLinks.zoneRowId,
    })
    .from(cloudflareDomainLinks)
    .where(inArray(cloudflareDomainLinks.zoneRowId, [...zoneName.keys()]))
    .for('update');

  const remaining = await usableZones(tx, others);
  const dropped: string[] = [];
  for (const link of links) {
    const copy = sameZone(zoneName.get(link.zoneRowId) as string, remaining);
    if (copy) await moveLink(tx, link.domainId, copy);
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
 * no running sync can write rows for its sites. The token is revoked at Cloudflare last, best
 * effort: only then is it sure to be the newest one.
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

  try {
    if (await loginStillInUse(removed.cfUserId)) return;
    await revokeToken(decryptSecret(tokenEnc, TOKEN_KEY));
  } catch (err) {
    log.warn({ connectionId, err: errorLabel(err) }, 'Cloudflare revoke skipped');
  }
}
