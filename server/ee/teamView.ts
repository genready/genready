import { and, asc, eq, isNull } from 'drizzle-orm';
import { users } from '@shared/schemas/auth';
import { accountInvites, accountMembers } from '@shared/schemas/agency';
import { db } from '../db';
import type { Account } from './account';
import { seatUsage } from './seats';

export interface TeamViewData {
  seats: number;
  used: number;
  owner: { name: string; email: string };
  members: { userId: string; name: string; email: string; suspended: boolean; createdAt: Date }[];
  invites: { id: string; email: string; expiresAt: Date; expired: boolean }[];
}

/**
 * The team of the account: the owner, the team seats (every member, paused
 * ones too, on every plan) and the open invites for a seat. Client logins and
 * client invites belong to the client routes and are not in it.
 */
export async function readTeamView(account: Account, now: Date): Promise<TeamViewData> {
  const ownerId = account.ownerId;
  const [usage, members, invites] = await Promise.all([
    seatUsage(ownerId, now),
    db
      .select({
        userId: accountMembers.userId,
        name: users.name,
        email: users.email,
        suspendedAt: accountMembers.suspendedAt,
        createdAt: accountMembers.createdAt,
      })
      .from(accountMembers)
      .innerJoin(users, eq(users.id, accountMembers.userId))
      .where(and(eq(accountMembers.ownerId, ownerId), eq(accountMembers.role, 'member')))
      .orderBy(asc(accountMembers.createdAt), asc(accountMembers.userId)),
    db
      .select({
        id: accountInvites.id,
        email: accountInvites.email,
        expiresAt: accountInvites.expiresAt,
      })
      .from(accountInvites)
      .where(
        and(
          eq(accountInvites.ownerId, ownerId),
          eq(accountInvites.role, 'member'),
          isNull(accountInvites.acceptedAt),
        ),
      )
      .orderBy(asc(accountInvites.createdAt), asc(accountInvites.id)),
  ]);

  return {
    seats: usage.seats,
    used: usage.used,
    owner: { name: account.owner.name, email: account.owner.email },
    members: members.map((m) => ({
      userId: m.userId,
      name: m.name,
      email: m.email,
      suspended: m.suspendedAt !== null,
      createdAt: m.createdAt,
    })),
    invites: invites.map((i) => ({
      id: i.id,
      email: i.email,
      expiresAt: i.expiresAt,
      expired: i.expiresAt.getTime() <= now.getTime(),
    })),
  };
}
