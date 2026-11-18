/**
 * The order of the scan queue, and where a queued scan stands in it.
 *
 * A scan waits as 'queued' when MAX_CONCURRENT_JOBS scans already run. Each
 * time a place frees, the worker starts the next scan in queue order
 * (nextQueuedReport): first the scans of plans with 'queue.priority', then
 * the rest, each group oldest first. The place in line is the count of queued
 * scans ahead of this one in that order, plus one.
 */
import { and, desc, eq, gt, gte, inArray, lt, or, sql, type SQL } from 'drizzle-orm';
import { analysisReports } from '@shared/schemas/reports';
import { users } from '@shared/schemas/auth';
import { PRIORITY_QUEUE_PLANS } from '@shared/plans';
import { db } from '../../db';
import { MAX_CONCURRENT_JOBS } from './config';

export interface QueuePlace {
  /** 1 = the next scan to start. */
  position: number;
  estimatedStartSeconds: number;
  /** True when the scan's owner has a plan with priority in the queue. */
  priority: boolean;
  /** Scans that run at the same time (MAX_CONCURRENT_JOBS). The queue view draws one lane each. */
  scanners: number;
}

/**
 * A queued scan older than this is failed by the stale sweep. With nothing
 * else in line a queued scan starts in seconds, so one this old waits behind
 * a long line of priority scans or was left by a restart. Its owner has most
 * likely left the page.
 */
export const MAX_QUEUED_MINUTES = 30;
export const QUEUE_TIMEOUT_MESSAGE =
  'The scan waited too long in line and did not start. Start it again.';

/** 1 for a scan whose owner's plan has priority, else 0. Needs `users` left-joined on the report. */
export const queuePriority: SQL<number> = sql<number>`(CASE WHEN ${inArray(users.plan, [
  ...PRIORITY_QUEUE_PLANS,
])} THEN 1 ELSE 0 END)`;

/** The next queued scan to start, in queue order. */
export function nextQueuedReport() {
  return db
    .select({ id: analysisReports.id })
    .from(analysisReports)
    .leftJoin(users, eq(users.id, analysisReports.userId))
    .where(eq(analysisReports.status, 'queued'))
    .orderBy(desc(queuePriority), analysisReports.createdAt)
    .limit(1);
}

/** Queued scans that start before a scan with this priority and creation time. */
export function aheadInQueue(mine: { priority: boolean; createdAt: Date }): SQL {
  const myPriority = mine.priority ? 1 : 0;
  return and(
    eq(analysisReports.status, 'queued'),
    or(
      gt(queuePriority, myPriority),
      and(eq(queuePriority, myPriority), lt(analysisReports.createdAt, mine.createdAt)),
    ),
  )!;
}

/** Queued scans the stale sweep fails: older than MAX_QUEUED_MINUTES. */
export const staleQueued: SQL = and(
  eq(analysisReports.status, 'queued'),
  sql`${analysisReports.createdAt} < NOW() - make_interval(mins => ${MAX_QUEUED_MINUTES})`,
)!;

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

async function hasQueuePriority(userId: string | null | undefined): Promise<boolean> {
  if (!userId) return false;
  const [owner] = await db
    .select({ plan: users.plan })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return !!owner && (PRIORITY_QUEUE_PLANS as readonly string[]).includes(owner.plan);
}

export async function getQueuePlace(report: {
  id: string;
  createdAt: Date;
  userId?: string | null;
}): Promise<QueuePlace> {
  const priority = await hasQueuePriority(report.userId);
  const [ahead] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(analysisReports)
    .leftJoin(users, eq(users.id, analysisReports.userId))
    .where(aheadInQueue({ priority, createdAt: report.createdAt }));
  const position = Number(ahead?.count ?? 0) + 1;
  return {
    position,
    estimatedStartSeconds: estimateStartSeconds(
      position,
      MAX_CONCURRENT_JOBS,
      await typicalScanSeconds(),
    ),
    priority,
    scanners: MAX_CONCURRENT_JOBS,
  };
}
