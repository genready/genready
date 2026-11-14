import { and, eq, isNull, or, type SQL } from 'drizzle-orm';
import { analysisReports } from '@shared/schemas/reports';

/**
 * Which reports belong in a "my reports" list.
 *
 * A signed-in user sees their own reports, plus any ownerless reports from
 * this browser's session (scans made before signing in that were not
 * transferred, e.g. after Google sign-in). A report another account owns is
 * never listed through the session id: the id lives in localStorage and
 * outlives a logout, so two accounts on one browser share it.
 */
export function reportListOwnerCondition(
  userId: string | undefined,
  sessionId: string | undefined,
): SQL | undefined {
  const ownerlessInSession = sessionId
    ? and(eq(analysisReports.sessionId, sessionId), isNull(analysisReports.userId))
    : undefined;
  if (userId && ownerlessInSession) {
    return or(eq(analysisReports.userId, userId), ownerlessInSession);
  }
  if (userId) return eq(analysisReports.userId, userId);
  return ownerlessInSession;
}
