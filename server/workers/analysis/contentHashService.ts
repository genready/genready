import crypto from 'crypto';
import { db } from '../../db';
import { analysisReports } from '@shared/schemas/reports';
import { eq, and, gt, desc, sql } from 'drizzle-orm';
import { workerLogger } from '../../utils/logger';
import { getTableColumns } from 'drizzle-orm';

// ── Content hash for cache deduplication ──────────────────────────────────

/** How long a cached result is considered valid */
const CACHE_TTL_HOURS = parseInt(process.env.ANALYSIS_CACHE_TTL_HOURS || '24', 10);

/**
 * Compute a SHA-256 hash of the static HTML after stripping volatile parts
 * (scripts, styles, nonce/csrf/session attributes, timestamps in meta tags).
 * Two fetches of an unchanged page should produce the same hash.
 */
export function computeContentHash(html: string): string {
  const stripped = html
    // Remove script and style blocks entirely (they contain build hashes, nonces, etc.)
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    // Remove HTML comments
    .replace(/<!--[\s\S]*?-->/g, '')
    // Remove nonce, csrf, session, token attributes
    .replace(/\s(?:nonce|csrf|data-csrf|data-token|data-session[-\w]*)="[^"]*"/gi, '')
    .replace(/\s(?:nonce|csrf|data-csrf|data-token|data-session[-\w]*)='[^']*'/gi, '')
    // Remove all inline style attributes (dynamic injection frameworks vary these)
    .replace(/\sstyle="[^"]*"/gi, '')
    .replace(/\sstyle='[^']*'/gi, '')
    // Normalize dynamic numeric values (counters, stats, prices, etc.)
    // Replace standalone numbers/metrics that vary per request
    .replace(/>\s*[\d,.]+[KkMmBbTt]?\s*</g, '>0<')
    .replace(/>\s*\$[\d,.]+\s*</g, '>$0<')
    .replace(/>\s*[\d,.]+%\s*</g, '>0%<')
    // Normalize data attributes with numeric or timestamp values
    .replace(/data-[\w-]+="[\d.,:T\-Z+]+"/gi, 'data-x="0"')
    // Collapse whitespace so minor formatting differences don't affect the hash
    .replace(/\s+/g, ' ')
    .trim();

  return crypto.createHash('sha256').update(stripped).digest('hex');
}

/**
 * Look for a recent completed analysis of the same URL with the same content hash.
 * Returns the report ID if found, null otherwise.
 */
export async function findCachedAnalysis(url: string, contentHash: string): Promise<string | null> {
  try {
    const cacheAfter = new Date(Date.now() - CACHE_TTL_HOURS * 3600 * 1000);
    const result = await db
      .select({ id: analysisReports.id })
      .from(analysisReports)
      .where(
        and(
          eq(analysisReports.url, url),
          eq(analysisReports.contentHash, contentHash),
          eq(analysisReports.status, 'complete'),
          gt(analysisReports.createdAt, cacheAfter),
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
 */
export async function cloneCachedResult(sourceId: string, targetId: string): Promise<boolean> {
  try {
    // Use sql template for parameterized WHERE clause, but raw SET clause
    // since the column list is built at startup from trusted schema metadata.
    const result = await db.execute(sql`
      UPDATE analysis_reports t SET ${sql.raw(CLONE_SET_SQL)}
      FROM analysis_reports s
      WHERE t.id = ${targetId} AND s.id = ${sourceId}
    `);
    return (result.rowCount ?? 0) > 0;
  } catch (err) {
    workerLogger.error({ err }, 'Error cloning cached result');
    return false;
  }
}
