import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../db';
import { analysisReports } from '@shared/schemas/reports';
import { stopScanWaits } from '../utils/scanStop';

/** Statuses an analysis can still be stopped in. */
export const CANCELLABLE_STATUSES = [
  'queued',
  'processing',
  'fetching',
  'rendering',
  'analyzing_ai',
] as const;

export type CancelOutcome =
  { kind: 'cancelled' } | { kind: 'not_found' } | { kind: 'not_cancellable'; status: string };

interface Caller {
  id: string;
  role?: string | null;
}

/**
 * Cancel an in-progress analysis on behalf of the caller.
 *
 * Reports are readable by anyone who has the link, so the row-level-security
 * read the API uses elsewhere returns other users' reports too. Ownership is
 * therefore checked here explicitly, and the update repeats it so the write is
 * scoped even if the lookup above it ever changes. Someone else's report is
 * reported as not found, the same as a missing one.
 */
export async function cancelReport(id: string, caller: Caller): Promise<CancelOutcome> {
  const isAdmin = caller.role === 'admin';

  const [row] = await db
    .select({ userId: analysisReports.userId, status: analysisReports.status })
    .from(analysisReports)
    .where(eq(analysisReports.id, id))
    .limit(1);

  if (!row || (!isAdmin && row.userId !== caller.id)) {
    return { kind: 'not_found' };
  }

  if (!(CANCELLABLE_STATUSES as readonly string[]).includes(row.status)) {
    return { kind: 'not_cancellable', status: row.status };
  }

  // Conditional update: a concurrent cancel or a finishing worker makes it
  // match nothing, which reads as "no longer cancellable" rather than success.
  const cancelled = await db
    .update(analysisReports)
    .set({ status: 'cancelled', errorMessage: 'Cancelled by user via API', updatedAt: new Date() })
    .where(
      and(
        isAdmin ? undefined : eq(analysisReports.userId, caller.id),
        inArray(analysisReports.status, [...CANCELLABLE_STATUSES]),
        eq(analysisReports.id, id),
      ),
    )
    .returning({ id: analysisReports.id });

  if (!cancelled.length) {
    return { kind: 'not_cancellable', status: 'already cancelled or completed' };
  }
  stopScanWaits(id);
  return { kind: 'cancelled' };
}
