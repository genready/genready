/**
 * The order of the scan queue, and where a queued scan stands in it.
 *
 * A scan waits as 'queued' when MAX_CONCURRENT_JOBS scans already run. Each
 * time a place frees, the worker starts the next scan in queue order
 * (nextQueuedReport). Owners take turns: the owner with the fewest scans
 * running or ahead in line goes first, so one account that queues many scans
 * cannot hold the line until the other scans time out (security audit run-3).
 * Within a turn, plans with 'queue.priority' go first, then the oldest scan.
 * The place in line is the scan's index in that order, plus one.
 */
import { and, desc, eq, gte, inArray, lt, sql, type SQL } from 'drizzle-orm';
import { analysisReports } from '@shared/schemas/reports';
import { users } from '@shared/schemas/auth';
import { PRIORITY_QUEUE_PLANS } from '@shared/plans';
import { storedPlan } from '../../selfHost/plan';
import { db } from '../../db';
import { MAX_CONCURRENT_JOBS } from './config';

export interface QueuePlace {
  /** 1 = the next scan to start. */
  position: number;
  estimatedStartSeconds: number;
  /** True when the scan's owner has a plan with priority in the queue. */
  priority: boolean;
}

/**
 * A queued scan older than this is failed by the stale sweep. With nothing
 * else in line a queued scan starts in seconds, so one this old waits behind
 * a long line or was left by a restart. Its owner has most likely left the
 * page.
 */
export const MAX_QUEUED_MINUTES = 30;
export const QUEUE_TIMEOUT_MESSAGE =
  'The scan waited too long in line and did not start. Start it again.';

/** Report statuses of a scan that holds an analysis place. */
const RUNNING_STATUSES = ['processing', 'analyzing', 'analyzing_ai'];
/** shortcut: scans past the oldest 2,000 active rows wait until older ones leave; raise it if the line ever gets this long. */
const MAX_QUEUE_ROWS = 2_000;

export interface QueuedScan {
  id: string;
  /** The account, or for a scan without one its session (or the scan itself). */
  owner: string;
  priority: boolean;
  createdAt: Date;
}

export function queueOwner(report: {
  id: string;
  userId: string | null;
  sessionId: string | null;
}): string {
  if (report.userId) return `user:${report.userId}`;
  if (report.sessionId) return `session:${report.sessionId}`;
  return `report:${report.id}`;
}

/**
 * Queued scans in the order they start. A scan's turn is the number of scans
 * its owner has running plus the owner's scans ahead of it in line.
 */
export function queueOrder(queued: QueuedScan[], running: Map<string, number>): QueuedScan[] {
  const byAge = [...queued].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const taken = new Map(running);
  const turns = byAge.map((scan) => {
    const turn = taken.get(scan.owner) ?? 0;
    taken.set(scan.owner, turn + 1);
    return { scan, turn };
  });
  return turns
    .sort(
      (a, b) =>
        a.turn - b.turn ||
        Number(b.scan.priority) - Number(a.scan.priority) ||
        a.scan.createdAt.getTime() - b.scan.createdAt.getTime(),
    )
    .map(({ scan }) => scan);
}

/** The queued scans in start order, read in one query with the running ones. */
async function queueNow(): Promise<QueuedScan[]> {
  const rows = await db
    .select({
      id: analysisReports.id,
      userId: analysisReports.userId,
      sessionId: analysisReports.sessionId,
      status: analysisReports.status,
      createdAt: analysisReports.createdAt,
      plan: users.plan,
    })
    .from(analysisReports)
    .leftJoin(users, eq(users.id, analysisReports.userId))
    .where(inArray(analysisReports.status, ['queued', ...RUNNING_STATUSES]))
    .orderBy(analysisReports.createdAt)
    .limit(MAX_QUEUE_ROWS);
  const queued: QueuedScan[] = [];
  const running = new Map<string, number>();
  for (const row of rows) {
    const owner = queueOwner(row);
    if (row.status !== 'queued') running.set(owner, (running.get(owner) ?? 0) + 1);
    else
      queued.push({
        id: row.id,
        owner,
        priority:
          !!row.plan && (PRIORITY_QUEUE_PLANS as readonly string[]).includes(storedPlan(row.plan)),
        createdAt: row.createdAt,
      });
  }
  return queueOrder(queued, running);
}

/** The next queued scan to start, in queue order. */
export async function nextQueuedReport(): Promise<{ id: string }[]> {
  return (await queueNow()).slice(0, 1).map(({ id }) => ({ id }));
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

export async function getQueuePlace(report: { id: string }): Promise<QueuePlace> {
  const line = await queueNow();
  const index = line.findIndex((scan) => scan.id === report.id);
  const position = Math.max(index, 0) + 1;
  return {
    position,
    estimatedStartSeconds: estimateStartSeconds(
      position,
      MAX_CONCURRENT_JOBS,
      await typicalScanSeconds(),
    ),
    priority: line[index]?.priority ?? false,
  };
}
