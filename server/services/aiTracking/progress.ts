/**
 * The progress of the newest run day that still has open runs: how many answers
 * are in, and about how long the rest takes. The estimate comes from the
 * measured speed. Before there is a speed, it is a range. When the runs do not
 * move, there is no time at all.
 */
import type { ProgressEta, RunProgress } from '../../../shared/aiVisibilityTypes';
import { pool } from '../../db';
import { addDays, todayUtc } from './schedule';

const MINUTE_MS = 60_000;
/** The speed of a long run is measured over this window. No answer in it: the runs do not move. */
const WINDOW_MIN = 15;
/** Below these, a measured speed says too little. */
const MIN_DONE = 8;
const MIN_ELAPSED_MIN = 4;
/** Minutes per open answer for the range. From the first real run: 96 answers, 26 minutes, 1 at a time. */
const RANGE_PER_ANSWER_MIN = { low: 0.1, high: 0.35 } as const;
const RANGE_STEP_MIN = 5;

export interface ProgressRow {
  done: number;
  total: number;
  /** When the runs of the day were planned. */
  created_at: Date | null;
  first_submitted_at: Date | null;
  /** Answers that came in during the last WINDOW_MIN minutes. */
  recent_done: number;
}

const roundUpTo = (step: number, n: number) => Math.max(step, Math.ceil(n / step) * step);

function rangeOf(left: number): ProgressEta {
  const low = roundUpTo(RANGE_STEP_MIN, left * RANGE_PER_ANSWER_MIN.low);
  const high = Math.max(
    low + RANGE_STEP_MIN,
    roundUpTo(RANGE_STEP_MIN, left * RANGE_PER_ANSWER_MIN.high),
  );
  return { kind: 'range', low, high };
}

const minutesLeft = (left: number, perMinute: number): ProgressEta => ({
  kind: 'minutes',
  minutes: Math.max(1, Math.ceil(left / perMinute)),
});

function etaOf(row: ProgressRow, now: Date): ProgressEta {
  const left = row.total - row.done;
  const minutesSince = (t: Date) => (now.getTime() - t.getTime()) / MINUTE_MS;
  if (!row.first_submitted_at) {
    const planned = row.created_at ? minutesSince(row.created_at) : 0;
    return planned > WINDOW_MIN ? { kind: 'none' } : rangeOf(left);
  }
  const elapsed = minutesSince(row.first_submitted_at);
  if (elapsed >= WINDOW_MIN) {
    return row.recent_done === 0
      ? { kind: 'none' }
      : minutesLeft(left, row.recent_done / WINDOW_MIN);
  }
  if (row.done < MIN_DONE || elapsed < MIN_ELAPSED_MIN) return rangeOf(left);
  return minutesLeft(left, row.done / elapsed);
}

/** Pure. Null without an open run day. */
export function progressOf(
  row: ProgressRow,
  now: Date,
  opts: { paused: boolean },
): RunProgress | null {
  if (row.total === 0) return null;
  const eta: ProgressEta = opts.paused ? { kind: 'none' } : etaOf(row, now);
  return { done: row.done, total: row.total, eta };
}

/**
 * Skipped runs were never sent, so they are not in the total. Only today and
 * yesterday (UTC) count: an older day with open runs is stuck, not in progress.
 */
export async function readProgress(
  domainId: string,
  now: Date,
  opts: { paused: boolean },
): Promise<RunProgress | null> {
  const { rows } = await pool.query<ProgressRow>(
    `WITH open_day AS (
       SELECT MAX(run_date) AS run_date FROM ai_tracking_runs
       WHERE domain_id = $1 AND kind = 'track' AND status IN ('pending', 'submitted')
         AND run_date >= $3::date)
     SELECT COUNT(*) FILTER (WHERE r.status NOT IN ('pending', 'submitted'))::int AS done,
            COUNT(*)::int AS total,
            MIN(r.created_at) AS created_at,
            MIN(r.submitted_at) AS first_submitted_at,
            COUNT(*) FILTER (WHERE r.completed_at >= $2)::int AS recent_done
     FROM ai_tracking_runs r JOIN open_day o ON r.run_date = o.run_date
     WHERE r.domain_id = $1 AND r.kind = 'track' AND r.status <> 'skipped'`,
    [domainId, new Date(now.getTime() - WINDOW_MIN * MINUTE_MS), addDays(todayUtc(now), -1)],
  );
  return rows[0] ? progressOf(rows[0], now, opts) : null;
}
