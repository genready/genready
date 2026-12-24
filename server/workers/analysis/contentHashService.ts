import { db } from '../../db';
import { analysisReports } from '@shared/schemas/reports';
import { eq, and, or, gt, desc, isNotNull, sql } from 'drizzle-orm';
import { workerLogger } from '../../utils/logger';
import { getTableColumns } from 'drizzle-orm';

// ── Content hash for cache deduplication ──────────────────────────────────

/** How long a cached result is considered valid */
const CACHE_TTL_HOURS = parseInt(process.env.ANALYSIS_CACHE_TTL_HOURS || '24', 10);

/**
 * How long a report whose AI call failed stands in for a new scan. After that,
 * the next scan of the page tries the AI again. A full scan can pay for a
 * screenshot, so this also limits what one unchanged page costs.
 */
const FAILED_AI_REUSE_MS = 60 * 60 * 1000;

// The hash itself lives in contentHash.ts, which has no database import so
// the fix verifier can use it too. Re-exported here so existing callers are
// unaffected.
export { computeContentHash } from './contentHash';

/** When this server process started. A deploy restarts it. */
const PROCESS_STARTED_AT = new Date();

/**
 * The oldest report the cache may reuse: within the TTL, and never from before
 * this process started. Results computed by an earlier build don't carry the
 * fixes deployed since, so an unchanged page is analysed again after a deploy.
 */
export function cacheCutoff(now: Date, processStartedAt: Date, ttlHours: number): Date {
  const ttlCutoff = new Date(now.getTime() - ttlHours * 3600 * 1000);
  return ttlCutoff > processStartedAt ? ttlCutoff : processStartedAt;
}

/**
 * Only a successful response can stand in for a fresh analysis. An error page
 * (a 402 pay-per-crawl notice, a 403 block) must reach error detection, which
 * runs after the cache lookup.
 */
export function shouldReuseCachedAnalysis(status: number): boolean {
  return status >= 200 && status < 300;
}

export async function findCachedAnalysis(url: string, contentHash: string): Promise<string | null> {
  try {
    const now = new Date();
    const cacheAfter = cacheCutoff(now, PROCESS_STARTED_AT, CACHE_TTL_HOURS);
    const failedAiAfter = new Date(now.getTime() - FAILED_AI_REUSE_MS);
    const result = await db
      .select({ id: analysisReports.id })
      .from(analysisReports)
      .where(
        and(
          eq(analysisReports.url, url),
          eq(analysisReports.contentHash, contentHash),
          eq(analysisReports.status, 'complete'),
          gt(analysisReports.createdAt, cacheAfter),
          or(
            // A new key needs a restart, and a restart already ends the cache.
            sql`coalesce(${analysisReports.aiPromptResults}->'ai_status'->>'reason', 'no_key') in ('no_key', 'key_refused')`,
            // Only the report that failed counts. A clone of it is a newer row,
            // so it would start the time again.
            and(eq(analysisReports.fromCache, false), gt(analysisReports.createdAt, failedAiAfter)),
          ),
        ),
      )
      .orderBy(desc(analysisReports.createdAt))
      .limit(1);
    return result.length > 0 ? result[0].id : null;
  } catch (err) {
    workerLogger.warn({ err }, 'Error checking for cached analysis');
    return null;
  }
}

/**
 * The stored screenshot of a recent report of the same page content (same URL
 * and content hash), or null. Lets cached clones share one paid capture.
 */
export async function findScreenshotForContent(
  url: string,
  contentHash: string,
): Promise<string | null> {
  const cacheAfter = cacheCutoff(new Date(), PROCESS_STARTED_AT, CACHE_TTL_HOURS);
  const [row] = await db
    .select({ screenshotUrl: analysisReports.screenshotUrl })
    .from(analysisReports)
    .where(
      and(
        eq(analysisReports.url, url),
        eq(analysisReports.contentHash, contentHash),
        isNotNull(analysisReports.screenshotUrl),
        gt(analysisReports.createdAt, cacheAfter),
      ),
    )
    .orderBy(desc(analysisReports.createdAt))
    .limit(1);
  return row?.screenshotUrl ?? null;
}

/**
 * Columns that should NOT be copied when cloning a cached result.
 * - `id`: primary key of the target row (must stay)
 * - `createdAt`: belongs to the target row
 * - `updatedAt`: set explicitly to NOW()
 * - `url`: the target may have a different URL (same content hash)
 * - `status`: set explicitly to 'complete'
 * - `userId`, `sessionId`: belong to the requesting user, not the source
 * - `currentStage`: transient UI state, cleared on completion
 * - `errorMessage`: should not carry over from a different report
 */
const CLONE_EXCLUDED_COLUMNS = new Set([
  'id',
  'createdAt',
  'updatedAt',
  'url',
  'status',
  'userId',
  'sessionId',
  'currentStage',
  'errorMessage',
  // Per-owner state: the source row may belong to another tenant (audit run-3).
  'domainId',
  'aiPromptPositions',
]);

// Build the SET clause dynamically from the Drizzle schema so new columns
// are automatically included without manual maintenance.
function buildCloneSetClause(): string {
  const columns = getTableColumns(analysisReports);
  const assignments: string[] = [];
  for (const [tsName, col] of Object.entries(columns)) {
    if (CLONE_EXCLUDED_COLUMNS.has(tsName)) continue;
    // col.name is the snake_case DB column name
    assignments.push(`${(col as any).name} = s.${(col as any).name}`);
  }
  // Always override status and updated_at
  assignments.push("status = 'complete'");
  assignments.push('updated_at = NOW()');
  return assignments.join(', ');
}

const CLONE_SET_SQL = buildCloneSetClause();

/**
 * Clone all result fields from a cached report into the new report.
 * The column list is derived from the Drizzle schema at startup, so adding
 * a new column to `analysisReports` automatically includes it in the clone.
 *
 * A report cancelled while its page was fetched is left alone: the clone sets
 * status 'complete', which would undo the cancel and announce the report as
 * finished. Returning false sends the worker down the fresh path, whose next
 * cancellation check stops it.
 */
export async function cloneCachedResult(sourceId: string, targetId: string): Promise<boolean> {
  try {
    // Use sql template for parameterized WHERE clause, but raw SET clause
    // since the column list is built at startup from trusted schema metadata.
    const result = await db.execute(sql`
      UPDATE analysis_reports t SET ${sql.raw(CLONE_SET_SQL)}
      FROM analysis_reports s
      WHERE t.id = ${targetId} AND s.id = ${sourceId} AND t.status <> 'cancelled'
    `);
    return (result.rowCount ?? 0) > 0;
  } catch (err) {
    workerLogger.error({ err }, 'Error cloning cached result');
    return false;
  }
}
