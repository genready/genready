import { and, asc, eq, inArray, isNotNull, isNull, notInArray } from 'drizzle-orm';
import { users } from '@shared/schemas/auth';
import { accountInvites, accountMembers, clients, clientSites } from '@shared/schemas/agency';
import { domains } from '@shared/schemas/domains';
import { CLIENT_NAME_MAX } from '@shared/ee/agency';
import { db } from '../db';
import { inTransaction } from '../services/aiTracking/transaction';
import { storage } from '../storage';
import { agencyName } from '../utils/pdfBranding';
import { AgencyError, ClientNotFoundError } from './errors';
import { endAccess } from './membership';
import { sendMembershipEmail } from './membershipEmail';
import { lockSeats } from './seats';

export { ClientNotFoundError };

const UNIQUE_VIOLATION = '23505';

export interface ClientView {
  id: string;
  name: string;
  createdAt: Date;
  /** Live sites only: an archived site is gone from the page. */
  domainIds: string[];
  users: { userId: string; name: string; email: string; suspended: boolean }[];
  /** Open invites. An expired one stays listed (marked) so the owner can resend it. */
  invites: { id: string; email: string; expiresAt: Date; expired: boolean }[];
}

function pgCode(err: unknown): unknown {
  const e = err as { code?: unknown; cause?: { code?: unknown } } | null;
  return e?.code ?? e?.cause?.code;
}

/** The unique index on (owner, lower(name)) refused the name. */
async function orNameTaken<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (pgCode(err) === UNIQUE_VIOLATION) throw new AgencyError('CLIENT_NAME_TAKEN');
    throw err;
  }
}

const tidy = (name: string): string => name.trim().slice(0, CLIENT_NAME_MAX);

/**
 * The client names to create from the old free-text names of the sites. Pure.
 * Each name is trimmed and cut to the limit. An empty name goes. Two names
 * that differ only in letter case are one client, and the first spelling stays.
 */
export function namesToCreate(names: readonly (string | null | undefined)[]): string[] {
  const seen = new Map<string, string>();
  for (const raw of names) {
    const name = tidy(raw ?? '');
    if (name && !seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), name);
  }
  return [...seen.values()];
}

/** True when the client exists and belongs to the owner. */
export async function ownsClient(ownerId: string, clientId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: clients.id })
    .from(clients)
    .where(and(eq(clients.id, clientId), eq(clients.ownerId, ownerId)))
    .limit(1);
  return Boolean(row);
}

/** Every client of the owner with its live sites, logins and open invites. 5 reads, whatever the count. */
export async function listClients(ownerId: string, now: Date = new Date()): Promise<ClientView[]> {
  const rows = await db
    .select()
    .from(clients)
    .where(eq(clients.ownerId, ownerId))
    .orderBy(asc(clients.name), asc(clients.id));
  if (rows.length === 0) return [];
  const ids = rows.map((c) => c.id);

  const [sites, logins, invites] = await Promise.all([
    db
      .select({ clientId: clientSites.clientId, domainId: clientSites.domainId })
      .from(clientSites)
      .innerJoin(domains, eq(domains.id, clientSites.domainId))
      .where(
        and(
          inArray(clientSites.clientId, ids),
          eq(domains.userId, ownerId),
          isNull(domains.archivedAt),
        ),
      )
      .orderBy(asc(domains.createdAt), asc(domains.id)),
    db
      .select({
        clientId: accountMembers.clientId,
        userId: accountMembers.userId,
        name: users.name,
        email: users.email,
        suspendedAt: accountMembers.suspendedAt,
      })
      .from(accountMembers)
      .innerJoin(users, eq(users.id, accountMembers.userId))
      .where(
        and(
          eq(accountMembers.ownerId, ownerId),
          eq(accountMembers.role, 'client'),
          inArray(accountMembers.clientId, ids),
        ),
      )
      .orderBy(asc(accountMembers.createdAt), asc(accountMembers.userId)),
    db
      .select({
        clientId: accountInvites.clientId,
        id: accountInvites.id,
        email: accountInvites.email,
        expiresAt: accountInvites.expiresAt,
      })
      .from(accountInvites)
      .where(
        and(
          eq(accountInvites.ownerId, ownerId),
          eq(accountInvites.role, 'client'),
          isNull(accountInvites.acceptedAt),
          inArray(accountInvites.clientId, ids),
        ),
      )
      .orderBy(asc(accountInvites.createdAt), asc(accountInvites.id)),
  ]);

  return rows.map((c) => ({
    id: c.id,
    name: c.name,
    createdAt: c.createdAt,
    domainIds: sites.filter((s) => s.clientId === c.id).map((s) => s.domainId),
    users: logins
      .filter((u) => u.clientId === c.id)
      .map((u) => ({
        userId: u.userId,
        name: u.name,
        email: u.email,
        suspended: u.suspendedAt !== null,
      })),
    invites: invites
      .filter((i) => i.clientId === c.id)
      .map((i) => ({
        id: i.id,
        email: i.email,
        expiresAt: i.expiresAt,
        expired: i.expiresAt.getTime() <= now.getTime(),
      })),
  }));
}

/** Make a client. CLIENT_NAME_TAKEN when the owner has a client with this name in any letter case. */
export async function createClient(ownerId: string, name: string): Promise<{ id: string }> {
  const [row] = await orNameTaken(() =>
    db
      .insert(clients)
      .values({ ownerId, name: tidy(name) })
      .returning({ id: clients.id }),
  );
  return { id: row.id };
}

/** Rename a client of the owner. False when there is none. CLIENT_NAME_TAKEN on a clash with another client. */
export async function renameClient(
  ownerId: string,
  clientId: string,
  name: string,
): Promise<boolean> {
  const rows = await orNameTaken(() =>
    db
      .update(clients)
      .set({ name: tidy(name) })
      .where(and(eq(clients.id, clientId), eq(clients.ownerId, ownerId)))
      .returning({ id: clients.id }),
  );
  return rows.length > 0;
}

/**
 * Delete a client of the owner. One transaction under the seat lock, so no
 * invite or accept of the client runs in the same moment: the logins of the
 * client go (also one that joined a moment ago), then the client row (the
 * cascade takes the sites and the invites). After the commit, every way in of
 * each login ends and each gets the email of a removal, best effort: a failed
 * step is logged (the user id and the error name) and does not stop the
 * others. The user rows stay as free accounts. False when there is no such
 * client.
 */
export async function deleteClient(ownerId: string, clientId: string): Promise<boolean> {
  const done = await inTransaction(async (client) => {
    await lockSeats(client, ownerId);
    const { rows: own } = await client.query<{ name: string }>(
      'SELECT name FROM clients WHERE id = $1 AND owner_id = $2',
      [clientId, ownerId],
    );
    if (own.length === 0) return null;
    const { rows: logins } = await client.query<{ user_id: string; email: string }>(
      `DELETE FROM account_members m USING users u
        WHERE u.id = m.user_id AND m.owner_id = $1 AND m.role = 'client' AND m.client_id = $2
        RETURNING m.user_id, u.email`,
      [ownerId, clientId],
    );
    await client.query('DELETE FROM clients WHERE id = $1 AND owner_id = $2', [clientId, ownerId]);
    return { name: own[0].name, logins };
  });
  if (!done) return false;
  if (done.logins.length > 0) await afterLoginsRemoved(ownerId, done.name, done.logins);
  return true;
}

/** End access and send the removal email for each login of a deleted client. Never throws. */
async function afterLoginsRemoved(
  ownerId: string,
  clientName: string,
  logins: readonly { user_id: string; email: string }[],
): Promise<void> {
  let agency = agencyName({});
  try {
    const owner = await storage.getUser(ownerId);
    if (owner) agency = agencyName(owner);
  } catch {
    // The email still goes, with the plain agency name.
  }
  for (const login of logins) {
    try {
      await endAccess(login.user_id);
    } catch (err) {
      console.error(
        `[clients] access end failed for user ${login.user_id} (${err instanceof Error ? err.name : 'unknown'})`,
      );
    }
    await sendMembershipEmail('removed', login.email, {
      agencyName: agency,
      role: 'client',
      clientName,
    });
  }
}

/**
 * The sites of a client are exactly `domainIds`. Each must be a live site of
 * the owner (SITE_NOT_FOUND otherwise, and nothing changes). A listed site that
 * is in another client moves here. A site of this client that is not listed
 * leaves it. One transaction. The ids are written in one order, so 2 parallel
 * calls cannot deadlock.
 */
export async function setClientSites(
  ownerId: string,
  clientId: string,
  domainIds: readonly string[],
): Promise<void> {
  const ids = [...new Set(domainIds)].sort();
  await db.transaction(async (tx) => {
    const [own] = await tx
      .select({ id: clients.id })
      .from(clients)
      .where(and(eq(clients.id, clientId), eq(clients.ownerId, ownerId)))
      .for('update');
    if (!own) throw new ClientNotFoundError();

    if (ids.length > 0) {
      const live = await tx
        .select({ id: domains.id })
        .from(domains)
        .where(
          and(inArray(domains.id, ids), eq(domains.userId, ownerId), isNull(domains.archivedAt)),
        );
      if (live.length !== ids.length) throw new AgencyError('SITE_NOT_FOUND');
    }

    await tx
      .delete(clientSites)
      .where(
        and(
          eq(clientSites.clientId, clientId),
          ...(ids.length > 0 ? [notInArray(clientSites.domainId, ids)] : []),
        ),
      );
    if (ids.length > 0) {
      await tx
        .insert(clientSites)
        .values(ids.map((domainId) => ({ domainId, clientId })))
        .onConflictDoUpdate({ target: clientSites.domainId, set: { clientId } });
    }
  });
}

/**
 * One client for each distinct old client name (domains.client_name) of the
 * live sites of the owner that are in no client, and the sites go in it. A
 * client with the same name in any letter case is reused. Safe to repeat and
 * to run twice at once: a second run finds nothing to do.
 */
export async function createClientsFromNames(
  ownerId: string,
): Promise<{ created: number; sitesAdded: number }> {
  return db.transaction(async (tx) => {
    const loose = await tx
      .select({ id: domains.id, name: domains.clientName })
      .from(domains)
      .leftJoin(clientSites, eq(clientSites.domainId, domains.id))
      .where(
        and(
          eq(domains.userId, ownerId),
          isNull(domains.archivedAt),
          isNotNull(domains.clientName),
          isNull(clientSites.domainId),
        ),
      );
    const wanted = namesToCreate(loose.map((s) => s.name)).sort((a, b) =>
      a.toLowerCase().localeCompare(b.toLowerCase()),
    );
    if (wanted.length === 0) return { created: 0, sitesAdded: 0 };

    // Same order in every call, so 2 parallel calls wait for each other and never deadlock.
    const inserted = await tx
      .insert(clients)
      .values(wanted.map((name) => ({ ownerId, name })))
      .onConflictDoNothing()
      .returning({ id: clients.id });
    const owned = await tx
      .select({ id: clients.id, name: clients.name })
      .from(clients)
      .where(eq(clients.ownerId, ownerId));
    const byName = new Map(owned.map((c) => [c.name.toLowerCase(), c.id]));

    const links = loose
      .flatMap((s) => {
        const clientId = byName.get(tidy(s.name ?? '').toLowerCase());
        return clientId ? [{ domainId: s.id, clientId }] : [];
      })
      .sort((a, b) => a.domainId.localeCompare(b.domainId));
    if (links.length === 0) return { created: inserted.length, sitesAdded: 0 };
    const added = await tx
      .insert(clientSites)
      .values(links)
      .onConflictDoNothing({ target: clientSites.domainId })
      .returning({ domainId: clientSites.domainId });
    return { created: inserted.length, sitesAdded: added.length };
  });
}

/** The client of each site that has one (only the clients of this owner). Sites without a client are not in the map. */
export async function clientOfDomains(
  ownerId: string,
  domainIds: readonly string[],
): Promise<Map<string, { id: string; name: string }>> {
  if (domainIds.length === 0) return new Map();
  const rows = await db
    .select({ domainId: clientSites.domainId, id: clients.id, name: clients.name })
    .from(clientSites)
    .innerJoin(clients, eq(clients.id, clientSites.clientId))
    .where(and(eq(clients.ownerId, ownerId), inArray(clientSites.domainId, [...domainIds])));
  return new Map(rows.map((r) => [r.domainId, { id: r.id, name: r.name }]));
}

/** The name of the client of a site, or null. Only a client of the owner of the site counts. */
export async function clientNameForDomain(domainId: string): Promise<string | null> {
  const [row] = await db
    .select({ name: clients.name })
    .from(clientSites)
    .innerJoin(clients, eq(clients.id, clientSites.clientId))
    .innerJoin(domains, eq(domains.id, clientSites.domainId))
    .where(and(eq(clientSites.domainId, domainId), eq(clients.ownerId, domains.userId)))
    .limit(1);
  return row?.name ?? null;
}
