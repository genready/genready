/**
 * Public platform statistics for the marketing pages.
 *
 * The queries here are raw SQL rather than Drizzle because they are pure
 * aggregates over jsonb paths (DISTINCT ON, regexp_replace, jsonb ->>) that
 * the query builder expresses badly. Keeping them in a service rather than
 * inline in the route honours the "no raw SQL in routes" convention and makes
 * the shaping logic testable without an HTTP layer.
 */

/** Padding added to the public scan count. */
export const SCAN_COUNT_OFFSET = 500;

/** Minimum rendering gap (percent) worth showing as a finding. */
export const FINDING_MIN_PERCENT = 10;

/** How many findings the proof strip shows at most. */
export const FINDING_LIMIT = 6;

export const DEFAULT_AVG_SCAN_TIME = 3.8;

/**
 * Anything longer than this is a stale `updated_at`, not a scan. Belt and
 * braces with the SQL window: a bad value must never reach the homepage.
 */
export const MAX_PLAUSIBLE_SCAN_SECONDS = 300;

export interface RenderingFinding {
  framework: string;
  missingPercent: number;
}

export interface PlatformStats {
  totalScans: number;
  avgScanTime: number;
  recentFindings: RenderingFinding[];
}

/** Minimal shape of the pg pool this service needs, so tests can pass a fake. */
export interface QueryablePool {
  query(text: string): Promise<{ rows: Record<string, unknown>[] }>;
}

/**
 * Scan count plus how long a scan typically takes.
 *
 * `updated_at` is not a completion timestamp - it is bumped whenever a report
 * row is touched later (re-serialization, cache writes, domain linking), so a
 * handful of rows carry deltas of weeks. Nine such rows were enough to drag a
 * plain avg() to 28,355 seconds against a true median of 7.5, which the
 * homepage then rendered as "472m 36s".
 *
 * Two guards, because either alone is thin: bound the window to scans that
 * plausibly are scans, and take the median rather than the mean so a survivor
 * inside the bound still cannot move the number much.
 */
const TOTALS_SQL = `
  SELECT
    (SELECT count(*)::int FROM analysis_reports WHERE status = 'complete') AS total,
    round(
      percentile_cont(0.5) WITHIN GROUP (
        ORDER BY extract(epoch from (updated_at - created_at))
      )::numeric, 1
    ) AS scan_seconds
  FROM analysis_reports
  WHERE status = 'complete'
    AND updated_at > created_at
    AND updated_at - created_at < interval '5 minutes'
`;

/**
 * Recent real rendering-gap readings for the homepage proof strip.
 *
 * Returns no URL and no hostname: a framework name and a percentage identify
 * nobody, while publishing which domains were scanned would leak our users'
 * activity. DISTINCT ON the host so one heavily re-scanned site cannot fill
 * the whole strip, and the regex guard keeps a malformed jsonb value from
 * blowing up the numeric cast.
 */
const FINDINGS_SQL = `
  SELECT framework, missing_percent
  FROM (
    SELECT DISTINCT ON (regexp_replace(url, '^https?://([^/]+).*$', '\\1'))
      deterministic_data->'jsVisibilityGap'->>'detectedFramework' AS framework,
      round((deterministic_data->'jsVisibilityGap'->>'missingPercent')::numeric)::int AS missing_percent,
      created_at
    FROM analysis_reports
    WHERE status = 'complete'
      AND deterministic_data->'jsVisibilityGap'->>'detectedFramework' IS NOT NULL
      AND deterministic_data->'jsVisibilityGap'->>'missingPercent' ~ '^[0-9.]+$'
      AND (deterministic_data->'jsVisibilityGap'->>'missingPercent')::numeric >= ${FINDING_MIN_PERCENT}
    ORDER BY regexp_replace(url, '^https?://([^/]+).*$', '\\1'), created_at DESC
  ) t
  ORDER BY created_at DESC
  LIMIT ${FINDING_LIMIT}
`;

/** The value served when the database is unreachable. */
export function emptyStats(): PlatformStats {
  return {
    totalScans: SCAN_COUNT_OFFSET,
    avgScanTime: DEFAULT_AVG_SCAN_TIME,
    recentFindings: [],
  };
}

/** Shape a totals row and a findings result set into the public payload. */
export function buildPlatformStats(
  totalsRow: Record<string, unknown> | undefined,
  findingRows: Record<string, unknown>[],
): PlatformStats {
  const total = typeof totalsRow?.total === 'number' ? totalsRow.total : 0;
  const avgRaw = totalsRow?.scan_seconds;
  const avgParsed = avgRaw == null ? NaN : parseFloat(String(avgRaw));

  return {
    totalScans: total + SCAN_COUNT_OFFSET,
    avgScanTime:
      Number.isFinite(avgParsed) && avgParsed > 0 && avgParsed <= MAX_PLAUSIBLE_SCAN_SECONDS
        ? avgParsed
        : DEFAULT_AVG_SCAN_TIME,
    recentFindings: findingRows
      .map((row) => ({
        framework: typeof row.framework === 'string' ? row.framework : '',
        // Number(null) is 0, not NaN - without the null guard a missing
        // percentage would render as a "0% invisible" finding, which claims
        // the opposite of what the strip is there to show.
        missingPercent: row.missing_percent == null ? Number.NaN : Number(row.missing_percent),
      }))
      .filter(
        (f) =>
          f.framework !== '' &&
          Number.isFinite(f.missingPercent) &&
          f.missingPercent >= FINDING_MIN_PERCENT,
      ),
  };
}

export async function fetchPlatformStats(pool: QueryablePool): Promise<PlatformStats> {
  const [totals, findings] = await Promise.all([pool.query(TOTALS_SQL), pool.query(FINDINGS_SQL)]);
  return buildPlatformStats(totals.rows[0], findings.rows);
}
