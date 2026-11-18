/**
 * Where a queued scan stands in line, and about when it starts.
 *
 * A scan waits as 'queued' when MAX_CONCURRENT_JOBS scans already run. The
 * worker starts the oldest queued scan each time a place frees
 * (claimQueuedSingle orders by created_at), so the place in line is the count
 * of queued scans created before this one, plus one.
 */
import { and, desc, eq, gte, lt, sql } from 'drizzle-orm';
import { analysisReports } from '@shared/schemas/reports';
import { db } from '../../db';
import { MAX_CONCURRENT_JOBS } from './config';

export interface QueuePlace {
  /** 1 = the next scan to start. */
  position: number;
  estimatedStartSeconds: number;
}

/** Used when there are no recent scans to measure. The 7-day median was 19 s on 2026-11-18. */
const FALLBACK_SCAN_SECONDS = 20;
/** A scan time over this is an outlier (a stuck scan the sweep failed), not a typical scan. */
const MAX_COUNTED_SCAN_SECONDS = 300;
const TYPICAL_SCAN_CACHE_MS = 5 * 60_000;

let typicalScanCache: { seconds: number; at: number } | null = null;

/**
 * The scan at place `position` starts when that many running scans have
 * ended. With `capacity` scans running at once, a place frees about every
 * `typicalScanSeconds / capacity`. Site scans use the same places, so this is
 * the shortest likely wait, rounded and never 0.
 */
export function estimateStartSeconds(
  position: number,
  capacity: number,
  typicalScanSeconds: number,
): number {
  return Math.max(1, Math.round((position * typicalScanSeconds) / Math.max(1, capacity)));
}

/** Median time from start to finish of the last 200 completed scans in 7 days. Cached 5 minutes. */
async function typicalScanSeconds(): Promise<number> {
  if (typicalScanCache && Date.now() - typicalScanCache.at < TYPICAL_SCAN_CACHE_MS) {
    return typicalScanCache.seconds;
  }
  const recent = db
    .select({
      seconds:
        sql<number>`extract(epoch from ${analysisReports.updatedAt} - ${analysisReports.createdAt})`.as(
          'seconds',
        ),
    })
    .from(analysisReports)
    .where(
      and(
        eq(analysisReports.status, 'complete'),
        gte(analysisReports.createdAt, sql`now() - interval '7 days'`),
      ),
    )
    .orderBy(desc(analysisReports.createdAt))
    .limit(200)
    .as('recent');
  const [row] = await db
    .select({
      median: sql<number | null>`percentile_cont(0.5) within group (order by ${recent.seconds})`,
    })
    .from(recent)
    .where(lt(recent.seconds, MAX_COUNTED_SCAN_SECONDS));
  const median = Number(row?.median);
  const seconds = Number.isFinite(median) && median > 0 ? median : FALLBACK_SCAN_SECONDS;
  typicalScanCache = { seconds, at: Date.now() };
  return seconds;
}

export async function getQueuePlace(report: { id: string; createdAt: Date }): Promise<QueuePlace> {
  const [ahead] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(analysisReports)
    .where(
      and(eq(analysisReports.status, 'queued'), lt(analysisReports.createdAt, report.createdAt)),
    );
  const position = Number(ahead?.count ?? 0) + 1;
  return {
    position,
    estimatedStartSeconds: estimateStartSeconds(
      position,
      MAX_CONCURRENT_JOBS,
      await typicalScanSeconds(),
    ),
  };
}
