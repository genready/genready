/**
 * Public platform statistics for the marketing pages.
 *
 * The queries here are raw SQL rather than Drizzle because they are pure
 * aggregates over jsonb paths (DISTINCT ON, regexp_replace, jsonb ->>) that
 * the query builder expresses badly. Keeping them in a service rather than
 * inline in the route honours the "no raw SQL in routes" convention and makes
 * the shaping logic testable without an HTTP layer.
 */

/** Minimum rendering gap (percent) worth showing as a finding. */
export const FINDING_MIN_PERCENT = 10;

/** How many findings the proof strip shows at most. */
export const FINDING_LIMIT = 6;

export interface RenderingFinding {
  framework: string;
  missingPercent: number;
}

export interface PlatformStats {
  recentFindings: RenderingFinding[];
}

/** Minimal shape of the pg pool this service needs, so tests can pass a fake. */
export interface QueryablePool {
  query(text: string): Promise<{ rows: Record<string, unknown>[] }>;
}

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
  return { recentFindings: [] };
}

/** Shape a findings result set into the public payload. */
export function buildPlatformStats(findingRows: Record<string, unknown>[]): PlatformStats {
  return {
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
  const findings = await pool.query(FINDINGS_SQL);
  return buildPlatformStats(findings.rows);
}
