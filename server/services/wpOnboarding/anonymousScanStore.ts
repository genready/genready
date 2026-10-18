import { and, desc, eq, gt, inArray, isNull, lt } from 'drizzle-orm';
import { db } from '../../db';
import type { DbExecutor } from '../../dbExecutor';
import { analysisReports, wpAnonymousScans, type AnalysisReport } from '@shared/schemas/reports';

/** A plugin can read or adopt a scan for 30 days (spec 6.4). */
export const ANON_SCAN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export function scanTokenCutoff(now: Date = new Date()): Date {
  return new Date(now.getTime() - ANON_SCAN_TTL_MS);
}

export interface NewAnonymousScan {
  url: string;
  host: string;
  pluginVersion: string;
  tokenHash: string;
}

/**
 * The report and its token row in one transaction, so no plugin report
 * exists without its token. user_id and session_id stay null: the plugin has
 * no browser session, so transferSessionReportsToUser never moves it.
 */
export async function insertAnonymousScan(scan: NewAnonymousScan): Promise<string> {
  return db.transaction(async (tx) => {
    const [report] = await tx
      .insert(analysisReports)
      .values({
        url: scan.url,
        userId: null,
        sessionId: null,
        finalScores: { apiScope: 'full', source: 'wordpress', pluginVersion: scan.pluginVersion },
      })
      .returning({ id: analysisReports.id });
    await tx
      .insert(wpAnonymousScans)
      .values({ reportId: report.id, host: scan.host, tokenHash: scan.tokenHash });
    return report.id;
  });
}

/** A readable scan: its token row is younger than the cutoff and nobody owns its report. */
function readableScan(scanId: string, cutoff: Date) {
  return and(
    eq(wpAnonymousScans.reportId, scanId),
    gt(wpAnonymousScans.createdAt, cutoff),
    isNull(analysisReports.userId),
  );
}

/** Only the token hash, so a wrong token never loads the report row. */
export function anonymousScanTokenQuery(executor: DbExecutor, scanId: string, cutoff: Date) {
  return executor
    .select({ tokenHash: wpAnonymousScans.tokenHash })
    .from(wpAnonymousScans)
    .innerJoin(analysisReports, eq(analysisReports.id, wpAnonymousScans.reportId))
    .where(readableScan(scanId, cutoff))
    .limit(1);
}

export async function findAnonymousScanTokenHash(
  scanId: string,
  cutoff: Date,
): Promise<string | null> {
  const [row] = await anonymousScanTokenQuery(db, scanId, cutoff);
  return row?.tokenHash ?? null;
}

/**
 * The report, after the token check. The same conditions again: a scan that
 * was adopted between the two reads gives null, not another account's report.
 */
export function anonymousScanReportQuery(executor: DbExecutor, scanId: string, cutoff: Date) {
  return executor
    .select({ report: analysisReports })
    .from(wpAnonymousScans)
    .innerJoin(analysisReports, eq(analysisReports.id, wpAnonymousScans.reportId))
    .where(readableScan(scanId, cutoff))
    .limit(1);
}

export async function loadAnonymousScanReport(
  scanId: string,
  cutoff: Date,
): Promise<AnalysisReport | null> {
  const [row] = await anonymousScanReportQuery(db, scanId, cutoff);
  return row?.report ?? null;
}

export function adoptionCandidatesQuery(
  executor: DbExecutor,
  input: { host: string; tokenHashes: string[]; cutoff: Date },
) {
  return executor
    .select({ reportId: wpAnonymousScans.reportId })
    .from(wpAnonymousScans)
    .innerJoin(analysisReports, eq(analysisReports.id, wpAnonymousScans.reportId))
    .where(
      and(
        inArray(wpAnonymousScans.tokenHash, input.tokenHashes),
        eq(wpAnonymousScans.host, input.host),
        gt(wpAnonymousScans.createdAt, input.cutoff),
        isNull(analysisReports.userId),
      ),
    )
    .orderBy(desc(wpAnonymousScans.createdAt))
    .for('update');
}

/**
 * Spec 6.3, inside the account transaction. Runs as the app's database
 * owner, never inside withRlsContext: the policy "Users can update their own
 * reports" hides rows with user_id null. Tokens for another host, expired,
 * used or unknown match no row and are ignored (R9). Newest first.
 */
export async function adoptAnonymousScans(
  tx: DbExecutor,
  input: { userId: string; host: string; tokenHashes: string[]; now?: Date },
): Promise<string[]> {
  if (input.tokenHashes.length === 0) return [];
  const rows = await adoptionCandidatesQuery(tx, {
    host: input.host,
    tokenHashes: input.tokenHashes,
    cutoff: scanTokenCutoff(input.now),
  });
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.reportId);
  const moved = await tx
    .update(analysisReports)
    .set({ userId: input.userId, updatedAt: new Date() })
    .where(and(inArray(analysisReports.id, ids), isNull(analysisReports.userId)))
    .returning({ id: analysisReports.id });
  await tx.delete(wpAnonymousScans).where(inArray(wpAnonymousScans.reportId, ids));
  const movedIds = new Set(moved.map((m) => m.id));
  return ids.filter((id) => movedIds.has(id));
}

export function expiredScanTokensQuery(executor: DbExecutor, cutoff: Date) {
  return executor
    .delete(wpAnonymousScans)
    .where(lt(wpAnonymousScans.createdAt, cutoff))
    .returning({ reportId: wpAnonymousScans.reportId });
}

/** The token rows go after 30 days; their reports stay (R10, Q2). */
export async function purgeExpiredScanTokens(cutoff: Date): Promise<number> {
  return (await expiredScanTokensQuery(db, cutoff)).length;
}
