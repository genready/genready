import { db } from '../db';
import { reportUnlocks } from '@shared/schemas/unlocks';
import { and, eq, gte, lt, sql } from 'drizzle-orm';

export async function findUnlock(userId: string, domain: string) {
  const rows = await db
    .select()
    .from(reportUnlocks)
    .where(and(eq(reportUnlocks.userId, userId), eq(reportUnlocks.domain, domain)))
    .limit(1);
  return rows[0] ?? null;
}

export async function countUnlocksInWindow(
  userId: string,
  start: Date,
  end: Date,
): Promise<number> {
  const rows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(reportUnlocks)
    .where(
      and(
        eq(reportUnlocks.userId, userId),
        gte(reportUnlocks.grantedAt, start),
        lt(reportUnlocks.grantedAt, end),
      ),
    );
  return rows[0]?.count ?? 0;
}

/** Insert a grant; ON CONFLICT DO NOTHING makes concurrent scans idempotent. */
export async function createUnlock(userId: string, domain: string): Promise<void> {
  await db.insert(reportUnlocks).values({ userId, domain }).onConflictDoNothing();
}
