import { db } from '../db';
import { reportUnlocks } from '@shared/schemas/unlocks';
import { and, eq, gte, lt, sql } from 'drizzle-orm';

/** `db` or a transaction handle from `db.transaction(async (tx) => ...)`. */
export type DbExecutor = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function findUnlock(userId: string, domain: string, dbOrTx: DbExecutor = db) {
  const rows = await dbOrTx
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
  dbOrTx: DbExecutor = db,
): Promise<number> {
  const rows = await dbOrTx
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
export async function createUnlock(
  userId: string,
  domain: string,
  dbOrTx: DbExecutor = db,
): Promise<void> {
  await dbOrTx.insert(reportUnlocks).values({ userId, domain }).onConflictDoNothing();
}
