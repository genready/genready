import { eq, sql } from 'drizzle-orm';
import { db } from '../db';
import { users } from '@shared/schemas/auth';

/**
 * claimed_at after a password is set: now, only the first time, and only for
 * accounts the plugin made. A later reset keeps the first value.
 */
export const claimedAtOnPasswordSet = sql`CASE WHEN ${users.createdVia} = 'wordpress' THEN COALESCE(${users.claimedAt}, now()) ELSE ${users.claimedAt} END`;

/**
 * The password and the claim in one update (spec 8.3). False when no row
 * changed, for example because the cleanup job deleted the account.
 */
export async function setPasswordAndClaim(userId: string, passwordHash: string): Promise<boolean> {
  const rows = await db
    .update(users)
    .set({ password: passwordHash, claimedAt: claimedAtOnPasswordSet, updatedAt: new Date() })
    .where(eq(users.id, userId))
    .returning({ id: users.id });
  return rows.length === 1;
}
