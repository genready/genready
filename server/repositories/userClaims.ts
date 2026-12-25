import { and, eq, isNull, sql } from 'drizzle-orm';
import { db } from '../db';
import { users, type User } from '@shared/schemas/auth';
import { isSelfHosted } from '../selfHost/mode';

/**
 * claimed_at after a password is set: now, only the first time, and only for
 * accounts the plugin made. A later reset keeps the first value.
 */
export const claimedAtOnPasswordSet = sql`CASE WHEN ${users.createdVia} = 'wordpress' THEN COALESCE(${users.claimedAt}, now()) ELSE ${users.claimedAt} END`;

/**
 * The password and the claim in one update (spec 8.3). False when no row
 * changed, for example because the cleanup job deleted the account. In a
 * self-hosted copy it also removes the Google account, so a reset ends every
 * way in. In one update: a row without both would open the sign-up again
 * (selfHost/signup.ts).
 */
export async function setPasswordAndClaim(userId: string, passwordHash: string): Promise<boolean> {
  const rows = await db
    .update(users)
    .set({
      password: passwordHash,
      claimedAt: claimedAtOnPasswordSet,
      updatedAt: new Date(),
      ...(isSelfHosted() ? { googleId: null } : {}),
    })
    .where(eq(users.id, userId))
    .returning({ id: users.id });
  return rows.length === 1;
}

/**
 * The Google claim in one update (spec 8.3, R12): link the Google ID, set
 * claimed_at and avatar only when empty. Only a row with no Google ID
 * changes. Null when no row changed, for example because the cleanup job
 * deleted the account.
 */
export async function claimWithGoogle(
  userId: string,
  googleId: string,
  avatar: string | null,
): Promise<User | null> {
  const [user] = await db
    .update(users)
    .set({
      googleId,
      claimedAt: sql`COALESCE(${users.claimedAt}, now())`,
      avatar: sql`COALESCE(${users.avatar}, ${avatar})`,
      updatedAt: new Date(),
    })
    .where(and(eq(users.id, userId), isNull(users.googleId)))
    .returning();
  return user ?? null;
}

/** The email of the row equals this email in any letter case. */
function emailMatches(email: string) {
  return sql`lower(${users.email}) = ${email.toLowerCase()}`;
}

/**
 * An account by email in any letter case. users.email is unique only as
 * written, and Google sign-in stores the email as Google sends it, so the
 * callers try the exact storage.getUserByEmail first.
 */
export async function findUserByEmailAnyCase(email: string): Promise<User | undefined> {
  const [user] = await db.select().from(users).where(emailMatches(email)).limit(1);
  return user;
}

/**
 * An unclaimed plugin account by email in any letter case (spec 8.3). Google
 * sign-in uses it only after the exact look-up misses, so the wider match
 * never applies to ordinary accounts.
 */
export async function findUnclaimedByEmail(email: string): Promise<User | undefined> {
  const [user] = await db
    .select()
    .from(users)
    .where(and(emailMatches(email), eq(users.createdVia, 'wordpress'), isNull(users.claimedAt)))
    .limit(1);
  return user;
}
