import { and, eq } from 'drizzle-orm';
import { users } from '@shared/schemas/auth';
import { accountMembers, clients } from '@shared/schemas/agency';
import type { MemberRole } from '@shared/ee/agency';
import { db } from '../db';
import { storage } from '../storage';
import { revokeAllApiKeysForUser } from '../services/apiKeyService';
import { revokeAllOAuthTokensForUser } from '../services/oauth/tokens';
import { agencyName } from '../utils/pdfBranding';
import { sendMembershipEmail } from './membershipEmail';
import { applySeatLimit } from './seats';

export interface MembershipRow {
  userId: string;
  email: string;
  role: MemberRole;
  /** 'invite' when an invite made the account. Read before the owner's rows go. */
  createdVia: string | null;
}

/**
 * End every way in for a user: sessions, API keys (the key cache is cleared)
 * and OAuth tokens. All 3 run even when 1 fails, then the first error goes up,
 * so one broken step never leaves the other 2 open.
 */
export async function endAccess(userId: string): Promise<void> {
  const steps = await Promise.allSettled([
    storage.deleteSessionsByUserId(userId),
    revokeAllApiKeysForUser(userId),
    revokeAllOAuthTokensForUser(userId),
  ]);
  const failed = steps.find((s): s is PromiseRejectedResult => s.status === 'rejected');
  if (failed) throw failed.reason;
}

/**
 * A member seat is free: give it to the oldest paused member now, so the Team
 * page never shows a free seat next to a paused member. Best effort: the
 * remove or leave is done already, so a failed fit is logged (the owner id
 * and the error name only) and never fails it. The next invite, accept or
 * plan change fits the seats again.
 */
async function refillSeats(ownerId: string): Promise<void> {
  try {
    await applySeatLimit(ownerId);
  } catch (err) {
    console.error(
      `[membership] seat fit failed for owner ${ownerId}: ${err instanceof Error ? err.name : 'unknown'}`,
    );
  }
}

/** What removeMember removes: a team seat, or a login of one named client. */
export type MemberScope = { role: 'member' } | { role: 'client'; clientId: string };

/**
 * Remove a team member or a client login of this owner. The scope names the
 * role, and the client for a client login, so an owner of another client or a
 * member cannot remove a login of a client that is not theirs to manage.
 * False when there is no such row. The user row stays as a free account.
 */
export async function removeMember(
  ownerId: string,
  userId: string,
  scope: MemberScope,
): Promise<boolean> {
  // The type forbids it. A caller that casts around the type gets a throw, not
  // a removal from any client of the owner.
  if (scope.role === 'client' && !scope.clientId) {
    throw new Error('Removing a client login needs the client id');
  }
  const where = [
    eq(accountMembers.userId, userId),
    eq(accountMembers.ownerId, ownerId),
    eq(accountMembers.role, scope.role),
    ...(scope.role === 'client' ? [eq(accountMembers.clientId, scope.clientId)] : []),
  ];
  const [row] = await db
    .select({
      clientId: accountMembers.clientId,
      email: users.email,
    })
    .from(accountMembers)
    .innerJoin(users, eq(users.id, accountMembers.userId))
    .where(and(...where))
    .limit(1);
  if (!row) return false;
  const deleted = await db
    .delete(accountMembers)
    .where(and(...where))
    .returning({ userId: accountMembers.userId });
  if (deleted.length === 0) return false;
  // The revoke comes first: it never waits for the seat lock. The refill runs
  // also when the revoke fails, because the seat is free either way.
  try {
    await endAccess(userId);
  } finally {
    if (scope.role === 'member') await refillSeats(ownerId);
  }

  const owner = await storage.getUser(ownerId);
  const clientName = row.clientId ? await clientNameOf(row.clientId) : null;
  await sendMembershipEmail('removed', row.email, {
    agencyName: owner ? agencyName(owner) : agencyName({}),
    role: scope.role,
    clientName,
  });
  return true;
}

export async function clientNameOf(clientId: string): Promise<string | null> {
  const [row] = await db
    .select({ name: clients.name })
    .from(clients)
    .where(eq(clients.id, clientId))
    .limit(1);
  return row?.name ?? null;
}

/**
 * A member or a client login leaves the team. No email. False when the user
 * has no row. A member frees a seat, so the seats of the owner are fitted.
 */
export async function leaveTeam(userId: string): Promise<boolean> {
  const deleted = await db
    .delete(accountMembers)
    .where(eq(accountMembers.userId, userId))
    .returning({ ownerId: accountMembers.ownerId, role: accountMembers.role });
  if (deleted.length === 0) return false;
  try {
    await endAccess(userId);
  } finally {
    if (deleted[0].role === 'member') await refillSeats(deleted[0].ownerId);
  }
  return true;
}

/** Every row of the account of the owner, with the email of the user. */
export async function listMemberships(ownerId: string): Promise<MembershipRow[]> {
  const rows = await db
    .select({
      userId: accountMembers.userId,
      email: users.email,
      role: accountMembers.role,
      createdVia: users.createdVia,
    })
    .from(accountMembers)
    .innerJoin(users, eq(users.id, accountMembers.userId))
    .where(eq(accountMembers.ownerId, ownerId));
  return rows.map((r) => ({ ...r, role: r.role as MemberRole }));
}

/** The account exists only for the client portal: an invite made it, and a client user cannot make data. */
function portalOnly(row: MembershipRow): boolean {
  return row.role === 'client' && row.createdVia === 'invite';
}

/**
 * The owner is gone and the rows with it. Every user loses access and gets an
 * email. A client login that an invite made is deleted: it exists only for the
 * portal. Every other user keeps the account as a free one, also a client user
 * who had an account before the invite (that account has data of its own).
 * One failed row is logged (the id only) and does not stop the others.
 */
export async function afterOwnerDeleted(
  agency: string,
  rows: readonly MembershipRow[],
): Promise<void> {
  for (const row of rows) {
    try {
      const remove = portalOnly(row);
      if (!remove) await endAccess(row.userId);
      await sendMembershipEmail('owner_deleted', row.email, {
        agencyName: agency,
        role: row.role,
        accountDeleted: remove,
      });
      if (remove) await storage.deleteUser(row.userId);
    } catch {
      console.error(`[membership] owner delete follow-up failed for user ${row.userId}`);
    }
  }
}
