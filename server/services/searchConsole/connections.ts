import { and, asc, eq, inArray, isNull, ne, notInArray } from 'drizzle-orm';
import { db } from '../../db';
import { decryptSecret, encryptSecret } from '../../lib/crypto';
import type { ServerEvent } from '@shared/analyticsEvents';
import { domains } from '@shared/schemas/domains';
import {
  searchConsoleConnections,
  searchConsoleDaily,
  searchConsoleDomainLinks,
  searchConsoleProperties,
} from '@shared/schemas/searchConsole';
import { trackEvent } from '../analyticsService';
import {
  GoogleApiError,
  GrantRevokedError,
  getAccessToken,
  isSearchConsoleConfigured,
  listSites,
  revokeToken,
} from './googleClient';
import { chooseLinks, provesOwnership, type DomainLink } from './matching';
import type { ConnectionView } from '@shared/searchConsoleTypes';
import { autoVerify } from './verification';

/** The connection does not exist or belongs to another user. */
export class ConnectionNotFoundError extends Error {
  constructor() {
    super('Search Console connection not found');
    this.name = 'ConnectionNotFoundError';
  }
}

export type { ConnectionView };

/** Error class and Google status only. A message could echo request data. */
function errorLabel(err: unknown): string {
  return err instanceof GoogleApiError ? `GoogleApiError ${err.status}` : (err as Error)?.name;
}

/**
 * Run `fn` with a fresh access token for a connection. When Google reports
 * the grant revoked, mark the connection revoked and rethrow so the caller
 * can react. Errors never carry the token: only fixed text is stored.
 */
export async function withAccessToken<T>(
  connectionId: string,
  fn: (token: string) => Promise<T>,
): Promise<T> {
  const [connection] = await db
    .select()
    .from(searchConsoleConnections)
    .where(eq(searchConsoleConnections.id, connectionId))
    .limit(1);
  if (!connection) throw new Error('Search Console connection not found');

  try {
    const refreshToken = decryptSecret(connection.refreshTokenEnc, 'SEARCH_CONSOLE_TOKEN_KEY');
    const accessToken = await getAccessToken(refreshToken);
    return await fn(accessToken);
  } catch (err) {
    if (err instanceof GrantRevokedError) {
      await db
        .update(searchConsoleConnections)
        .set({
          status: 'revoked',
          lastError: 'Google access was revoked or expired.',
          updatedAt: new Date(),
        })
        .where(eq(searchConsoleConnections.id, connectionId));
    }
    throw err;
  }
}

/**
 * Store a Google account for the user, or update it when the same Google
 * account (same subject id) is connected again. The email is a display
 * label only: accounts are matched on (userId, googleSub), never on email.
 */
export async function saveConnection(
  userId: string,
  t: { refreshToken: string; sub: string; email: string },
): Promise<string> {
  const now = new Date();
  const refreshTokenEnc = encryptSecret(t.refreshToken, 'SEARCH_CONSOLE_TOKEN_KEY');
  const [row] = await db
    .insert(searchConsoleConnections)
    .values({
      userId,
      googleSub: t.sub,
      googleEmail: t.email,
      refreshTokenEnc,
      status: 'active',
      lastError: null,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [searchConsoleConnections.userId, searchConsoleConnections.googleSub],
      set: {
        googleEmail: t.email,
        refreshTokenEnc,
        status: 'active',
        lastError: null,
        updatedAt: now,
      },
    })
    .returning({ id: searchConsoleConnections.id });
  return row.id;
}

/**
 * Ask Google for one connection's properties and store them. A Google or
 * token failure is recorded on the connection and does not throw, so the
 * other connections still sync. The stored properties stay as they were.
 */
async function syncConnectionProperties(userId: string, connectionId: string): Promise<void> {
  let sites: { siteUrl: string; permissionLevel: string }[];
  try {
    sites = await withAccessToken(connectionId, (token) => listSites(token));
  } catch (err) {
    console.warn(
      `[search-console] listing properties failed for ${connectionId}: ${errorLabel(err)}`,
    );
    // withAccessToken already marked a revoked grant and wrote its own text.
    if (!(err instanceof GrantRevokedError)) {
      await db
        .update(searchConsoleConnections)
        .set({
          lastError:
            err instanceof GoogleApiError
              ? 'Google could not list your Search Console properties. GenReady tries again later.'
              : 'Your Search Console properties could not be loaded. GenReady tries again later.',
          updatedAt: new Date(),
        })
        .where(eq(searchConsoleConnections.id, connectionId));
    }
    return;
  }

  const now = new Date();
  // One row per siteUrl. An account holds few properties, so one upsert each.
  const unique = [...new Map(sites.map((s) => [s.siteUrl, s])).values()];
  if (unique.length === 0) {
    // An empty answer for an account that had properties is more likely a
    // Google glitch than a real change. Deleting would cascade to the links
    // and the stored history, which cannot be loaded back for free. Keep them.
    const [stored] = await db
      .select({ id: searchConsoleProperties.id })
      .from(searchConsoleProperties)
      .where(eq(searchConsoleProperties.connectionId, connectionId))
      .limit(1);
    if (stored) {
      console.warn(`[search-console] Google listed no property for ${connectionId}, kept stored`);
      await db
        .update(searchConsoleConnections)
        .set({
          lastError:
            'Google listed no Search Console property for this account. GenReady kept the stored ones and tries again later.',
          updatedAt: now,
        })
        .where(eq(searchConsoleConnections.id, connectionId));
      return;
    }
  }
  for (const site of unique) {
    await db
      .insert(searchConsoleProperties)
      .values({
        connectionId,
        userId,
        siteUrl: site.siteUrl,
        permissionLevel: site.permissionLevel,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [searchConsoleProperties.connectionId, searchConsoleProperties.siteUrl],
        set: { permissionLevel: site.permissionLevel, updatedAt: now },
      });
  }
  if (unique.length > 0) {
    const notListed = and(
      eq(searchConsoleProperties.connectionId, connectionId),
      notInArray(
        searchConsoleProperties.siteUrl,
        unique.map((s) => s.siteUrl),
      ),
    );
    // The delete cascades to links and daily rows: move links to another account's copy first.
    await keepLinksOfDroppedProperties(userId, connectionId, notListed);
    await db.delete(searchConsoleProperties).where(notListed);
  }
  await db
    .update(searchConsoleConnections)
    .set({ lastError: null, updatedAt: now })
    .where(eq(searchConsoleConnections.id, connectionId));
}

/** The stored properties of the user's active connections, optionally without one. */
async function activeProperties(
  userId: string,
  exceptConnectionId?: string,
): Promise<StoredProperty[]> {
  return (
    db
      .select({
        id: searchConsoleProperties.id,
        siteUrl: searchConsoleProperties.siteUrl,
        permissionLevel: searchConsoleProperties.permissionLevel,
      })
      .from(searchConsoleProperties)
      .innerJoin(
        searchConsoleConnections,
        eq(searchConsoleProperties.connectionId, searchConsoleConnections.id),
      )
      .where(
        and(
          eq(searchConsoleProperties.userId, userId),
          eq(searchConsoleConnections.userId, userId),
          eq(searchConsoleConnections.status, 'active'),
          exceptConnectionId ? ne(searchConsoleConnections.id, exceptConnectionId) : undefined,
        ),
      )
      // A stable order, so ties in chooseLinks always fall the same way.
      .orderBy(asc(searchConsoleProperties.id))
  );
}

function track(userId: string, eventType: ServerEvent, eventData: Record<string, unknown>): void {
  trackEvent({ userId, eventType, eventData }).catch((err) =>
    console.warn(`[search-console] trackEvent ${eventType} failed: ${(err as Error)?.name}`),
  );
}

type StoredProperty = { id: string; siteUrl: string; permissionLevel: string };

interface CurrentLink {
  id: string;
  domainId: string;
  propertyId: string;
  filtered: boolean;
  /** The siteUrl of the property the link uses now. */
  siteUrl: string;
}

/** The user's links with the siteUrl of their property, optionally only those of one connection. */
function currentLinks(userId: string, connectionId?: string): Promise<CurrentLink[]> {
  return db
    .select({
      id: searchConsoleDomainLinks.id,
      domainId: searchConsoleDomainLinks.domainId,
      propertyId: searchConsoleDomainLinks.propertyId,
      filtered: searchConsoleDomainLinks.filtered,
      siteUrl: searchConsoleProperties.siteUrl,
    })
    .from(searchConsoleDomainLinks)
    .innerJoin(domains, eq(searchConsoleDomainLinks.domainId, domains.id))
    .innerJoin(
      searchConsoleProperties,
      eq(searchConsoleDomainLinks.propertyId, searchConsoleProperties.id),
    )
    .where(
      and(
        eq(domains.userId, userId),
        connectionId ? eq(searchConsoleProperties.connectionId, connectionId) : undefined,
      ),
    );
}

/** Thrown inside moveLink's transaction to roll it back. Never leaves moveLink. */
class LinkChangedError extends Error {
  constructor() {
    super('Search Console link changed');
    this.name = 'LinkChangedError';
  }
}

/**
 * Point a link at its new property (or new `filtered`), in one transaction.
 * A move to another copy of the same Google property (same siteUrl, another
 * connection of the user) keeps the stored rows and the history: the rows
 * take the new property_id, so the cascade on a later delete of the old
 * property row does not take them. A move to a different property deletes
 * the rows and resets historyLoadedAt: the next sync loads the new one.
 *
 * The link row is updated first, and only while it is still on the property
 * it was read with. That also locks it until the commit, as the sync job
 * locks it before its writes. When another request changed it meanwhile,
 * nothing is written and the link is left as that request set it.
 */
async function moveLink(
  current: CurrentLink,
  link: DomainLink,
  newSiteUrl: string | undefined,
  now: Date,
): Promise<void> {
  const propertyChanged = current.propertyId !== link.propertyId;
  const sameSite = propertyChanged && newSiteUrl === current.siteUrl;
  try {
    await db.transaction(async (tx) => {
      const updated = await tx
        .update(searchConsoleDomainLinks)
        .set({
          propertyId: link.propertyId,
          filtered: link.filtered,
          updatedAt: now,
          // History loaded from another property does not count for the new one.
          ...(propertyChanged && !sameSite ? { historyLoadedAt: null } : {}),
        })
        .where(
          and(
            eq(searchConsoleDomainLinks.id, current.id),
            eq(searchConsoleDomainLinks.propertyId, current.propertyId),
          ),
        )
        .returning({ id: searchConsoleDomainLinks.id });
      if (updated.length === 0) throw new LinkChangedError();
      if (sameSite) {
        await tx
          .update(searchConsoleDaily)
          .set({ propertyId: link.propertyId })
          .where(eq(searchConsoleDaily.domainId, link.domainId));
      } else if (propertyChanged) {
        await tx.delete(searchConsoleDaily).where(eq(searchConsoleDaily.domainId, link.domainId));
      }
    });
  } catch (err) {
    if (!(err instanceof LinkChangedError)) throw err;
    console.warn(`[search-console] link ${current.id} moved by another request, left as it is`);
  }
}

function ownedDomains(userId: string): Promise<{ id: string; hostname: string }[]> {
  return db
    .select({ id: domains.id, hostname: domains.hostname })
    .from(domains)
    .where(and(eq(domains.userId, userId), isNull(domains.archivedAt)));
}

/**
 * Before properties go (a disconnect, or an account that stops listing a
 * property): move each leaving link whose best match among the remaining
 * properties is a copy of the same Google property (same siteUrl), so the
 * delete cascade does not take the stored rows. Other links are left to the
 * cascade, as before.
 */
async function keepSameSiteLinks(
  userId: string,
  leaving: CurrentLink[],
  remaining: StoredProperty[],
): Promise<void> {
  if (leaving.length === 0) return;
  const desired = new Map(
    chooseLinks(await ownedDomains(userId), remaining).map((l) => [l.domainId, l]),
  );
  const siteUrlOf = new Map(remaining.map((p) => [p.id, p.siteUrl]));
  const now = new Date();
  for (const current of leaving) {
    const link = desired.get(current.domainId);
    if (link && siteUrlOf.get(link.propertyId) === current.siteUrl) {
      await moveLink(current, link, current.siteUrl, now);
    }
  }
}

/**
 * Before a connection's properties that Google no longer lists are deleted:
 * a link to one of them moves to another active connection's copy of the
 * same siteUrl, with its rows and history.
 */
async function keepLinksOfDroppedProperties(
  userId: string,
  connectionId: string,
  notListed: ReturnType<typeof and>,
): Promise<void> {
  const dropped = await db
    .select({ id: searchConsoleProperties.id })
    .from(searchConsoleProperties)
    .where(notListed);
  if (dropped.length === 0) return;
  const droppedIds = new Set(dropped.map((p) => p.id));
  const leaving = (await currentLinks(userId, connectionId)).filter((l) =>
    droppedIds.has(l.propertyId),
  );
  if (leaving.length === 0) return;
  const remaining = (await activeProperties(userId)).filter((p) => !droppedIds.has(p.id));
  await keepSameSiteLinks(userId, leaving, remaining);
}

/**
 * Recompute every link of the user's non-archived domains. chooseLinks gets
 * the full domain list because `filtered` depends on sibling subdomains.
 * Inserts new links, updates changed ones, deletes the ones that no longer
 * match. Returns the number of linked domains.
 */
async function recomputeLinks(userId: string, props: StoredProperty[]): Promise<number> {
  const desired = chooseLinks(await ownedDomains(userId), props);
  const siteUrlOf = new Map(props.map((p) => [p.id, p.siteUrl]));

  const existing = await currentLinks(userId);
  const byDomain = new Map(existing.map((l) => [l.domainId, l]));
  const now = new Date();

  for (const link of desired) {
    const current = byDomain.get(link.domainId);
    if (!current) {
      // A concurrent refresh may have linked it a moment ago: that is fine.
      const inserted = await db
        .insert(searchConsoleDomainLinks)
        .values({ ...link, updatedAt: now })
        .onConflictDoNothing({ target: searchConsoleDomainLinks.domainId })
        .returning({ id: searchConsoleDomainLinks.id });
      if (inserted.length > 0) {
        track(userId, 'search_console_property_matched', { filtered: link.filtered });
      }
      continue;
    }
    if (current.propertyId === link.propertyId && current.filtered === link.filtered) continue;
    await moveLink(current, link, siteUrlOf.get(link.propertyId), now);
  }

  // The 90-day purge finds daily rows only through a link, so the rows of a
  // dropped link (archived domain, revoked or lost property) go with it.
  const keep = new Set(desired.map((l) => l.domainId));
  const stale = existing.filter((l) => !keep.has(l.domainId));
  if (stale.length > 0) {
    await db.transaction(async (tx) => {
      await tx.delete(searchConsoleDomainLinks).where(
        inArray(
          searchConsoleDomainLinks.id,
          stale.map((l) => l.id),
        ),
      );
      await tx.delete(searchConsoleDaily).where(
        inArray(
          searchConsoleDaily.domainId,
          stale.map((l) => l.domainId),
        ),
      );
    });
  }
  return desired.length;
}

/**
 * List the properties of every active connection, store them, recompute the
 * user's domain links and verify the domains a property proves. A failing
 * connection keeps its stored properties and records `lastError`.
 */
export async function refreshProperties(
  userId: string,
): Promise<{ properties: number; linked: number; verified: number }> {
  const active = await db
    .select({ id: searchConsoleConnections.id })
    .from(searchConsoleConnections)
    .where(
      and(
        eq(searchConsoleConnections.userId, userId),
        eq(searchConsoleConnections.status, 'active'),
      ),
    );
  for (const { id } of active) await syncConnectionProperties(userId, id);

  const props = await activeProperties(userId);
  const linked = await recomputeLinks(userId, props);
  const verified = await autoVerify(userId);
  return { properties: props.length, linked, verified };
}

/**
 * After a domain is added: link it at once when the user has an active
 * connection, then load the history of the new link, so its chart does not
 * wait for the next 04:00 UTC run. Fire and forget. It never delays or fails
 * the caller.
 */
export function refreshAfterDomainAdded(userId: string): void {
  if (!isSearchConsoleConfigured()) return;
  void (async () => {
    const [connection] = await db
      .select({ id: searchConsoleConnections.id })
      .from(searchConsoleConnections)
      .where(
        and(
          eq(searchConsoleConnections.userId, userId),
          eq(searchConsoleConnections.status, 'active'),
        ),
      )
      .limit(1);
    if (!connection) return;
    await refreshProperties(userId);
    // A dynamic import: the sync job imports this module.
    const { loadNewHistory } = await import('../../jobs/searchConsoleSync');
    await loadNewHistory(userId);
  })().catch((err) =>
    console.warn(`[search-console] refresh after domain add failed: ${errorLabel(err)}`),
  );
}

/** The user's connections with their properties. Never includes the token. */
export async function listConnections(userId: string): Promise<ConnectionView[]> {
  const rows = await db
    .select({
      id: searchConsoleConnections.id,
      googleEmail: searchConsoleConnections.googleEmail,
      status: searchConsoleConnections.status,
    })
    .from(searchConsoleConnections)
    .where(eq(searchConsoleConnections.userId, userId));
  if (rows.length === 0) return [];

  const props = await db
    .select({
      id: searchConsoleProperties.id,
      connectionId: searchConsoleProperties.connectionId,
      siteUrl: searchConsoleProperties.siteUrl,
      permissionLevel: searchConsoleProperties.permissionLevel,
    })
    .from(searchConsoleProperties)
    .where(eq(searchConsoleProperties.userId, userId));
  const linkRows = await db
    .select({
      propertyId: searchConsoleDomainLinks.propertyId,
      domainId: searchConsoleDomainLinks.domainId,
    })
    .from(searchConsoleDomainLinks)
    .innerJoin(domains, eq(searchConsoleDomainLinks.domainId, domains.id))
    .where(eq(domains.userId, userId));
  // A domain property can serve several domains, so each property lists all of them.
  const domainsOf = new Map<string, string[]>();
  for (const l of linkRows) {
    domainsOf.set(l.propertyId, [...(domainsOf.get(l.propertyId) ?? []), l.domainId]);
  }

  return rows.map((c) => ({
    id: c.id,
    googleEmail: c.googleEmail,
    status: c.status,
    properties: props
      .filter((p) => p.connectionId === c.id)
      .map((p) => ({
        siteUrl: p.siteUrl,
        permissionLevel: p.permissionLevel,
        domainIds: domainsOf.get(p.id) ?? [],
      })),
  }));
}

/**
 * True when an active connection of any user, other than `exceptConnectionId`,
 * holds this Google account. Google keeps one grant per account and client,
 * so revoking any token of that account would end that connection too.
 * Returns only a yes or no: no data of another user leaves this function.
 */
export async function hasActiveGrant(
  googleSub: string,
  exceptConnectionId?: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: searchConsoleConnections.id })
    .from(searchConsoleConnections)
    .where(
      and(
        eq(searchConsoleConnections.googleSub, googleSub),
        eq(searchConsoleConnections.status, 'active'),
        exceptConnectionId ? ne(searchConsoleConnections.id, exceptConnectionId) : undefined,
      ),
    )
    .limit(1);
  return Boolean(row);
}

/**
 * Remove a connection of the user. Revokes the token at Google (best
 * effort) unless another active connection, of any user, holds the same
 * Google account: Google keeps one grant per account and client, so a
 * revoke would end that connection too. Then marks as failed the Search Console verified domains that no
 * other active connection of the user still proves, then deletes the
 * connection. A link that another active connection's copy of the same
 * property can take moves there first, with its rows and history. The delete
 * cascades to the other properties, links and daily rows of the connection.
 * Throws ConnectionNotFoundError for an unknown id or another user's one.
 */
export async function disconnect(userId: string, connectionId: string): Promise<void> {
  const ownConnection = and(
    eq(searchConsoleConnections.id, connectionId),
    eq(searchConsoleConnections.userId, userId),
  );
  const [connection] = await db
    .select({
      googleSub: searchConsoleConnections.googleSub,
      refreshTokenEnc: searchConsoleConnections.refreshTokenEnc,
    })
    .from(searchConsoleConnections)
    .where(ownConnection)
    .limit(1);
  if (!connection) throw new ConnectionNotFoundError();

  if (!(await hasActiveGrant(connection.googleSub, connectionId))) {
    try {
      await revokeToken(decryptSecret(connection.refreshTokenEnc, 'SEARCH_CONSOLE_TOKEN_KEY'));
    } catch (err) {
      console.warn(`[search-console] revoke skipped for ${connectionId}: ${errorLabel(err)}`);
    }
  }

  const remaining = await activeProperties(userId, connectionId);
  const scVerified = await db
    .select({ id: domains.id, hostname: domains.hostname })
    .from(domains)
    .where(
      and(
        eq(domains.userId, userId),
        eq(domains.verificationStatus, 'verified'),
        eq(domains.verificationMethod, 'search_console'),
      ),
    );
  const unproved = scVerified
    .filter((d) => !remaining.some((p) => provesOwnership(d.hostname, p)))
    .map((d) => d.id);
  if (unproved.length > 0) {
    // The same fields runVerification writes when a check fails. No email.
    await db
      .update(domains)
      .set({ verificationStatus: 'failed', lastVerificationCheck: new Date() })
      .where(and(eq(domains.userId, userId), inArray(domains.id, unproved)));
  }

  // Another account of the user with the same property keeps the stored history.
  await keepSameSiteLinks(userId, await currentLinks(userId, connectionId), remaining);
  await db.delete(searchConsoleConnections).where(ownConnection);
}
