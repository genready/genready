/**
 * The free snapshot: 5 prompts on every engine, once per account. This file has
 * the request and the result. snapshotProcess.ts starts and ends the snapshots.
 * The row in ai_snapshots is the state, so every function is safe to repeat and
 * safe with 2 callers.
 *
 * A row with reused_from_user_id has no runs of its own: it shows the runs of
 * that account. Such a row is never a source itself.
 */
import { AI_ENGINES } from '../../../shared/aiTracking';
import type { SnapshotStatus, SnapshotView } from '../../../shared/aiVisibilityTypes';
import { pool } from '../../db';
import { normalizeHostname } from '../domainService';
import { COUNTED_RUN_SQL } from './analysis';
import { hasTracking } from './queue';

const REUSE_MS = 30 * 86_400_000;

/** A result that is completed at this time or later is reused for its hostname. */
export function reusableSince(now: Date): Date {
  return new Date(now.getTime() - REUSE_MS);
}

// --- Read -----------------------------------------------------------------------

interface SnapshotState {
  hostname: string;
  plan: string | null;
  role: string;
  /** Null: the account has no snapshot. */
  status: Exclude<SnapshotStatus, 'not_eligible'> | null;
  snapshot_hostname: string | null;
  /** The domain that has the runs. Null also when the source of a reused snapshot is gone. */
  runs_domain_id: string | null;
  /** The snapshot still waits, but its domain was removed. */
  abandoned: boolean;
}

/**
 * Null when the domain is not a live domain of the user. With `activeOnly`, a
 * paused domain counts as not live: a paused site starts no paid work, but its
 * card still shows the snapshot it has.
 */
async function readState(
  userId: string,
  domainId: string,
  activeOnly = false,
): Promise<SnapshotState | null> {
  const { rows } = await pool.query<SnapshotState>(
    `SELECT d.hostname, u.plan, u.role, s.status, s.hostname AS snapshot_hostname,
            CASE WHEN s.reused_from_user_id IS NULL THEN s.domain_id ELSE src.domain_id END AS runs_domain_id,
            COALESCE(s.status = 'queued' AND own.archived_at IS NOT NULL, FALSE) AS abandoned
     FROM domains d
     JOIN users u ON u.id = d.user_id
     LEFT JOIN ai_snapshots s ON s.user_id = u.id
     LEFT JOIN domains own ON own.id = s.domain_id
     LEFT JOIN ai_snapshots src ON src.user_id = s.reused_from_user_id AND src.hostname = s.hostname
       AND src.status = 'done' AND src.reused_from_user_id IS NULL
     WHERE d.id = $1 AND d.user_id = $2 AND d.archived_at IS NULL
       AND ($3::boolean = FALSE OR d.paused_at IS NULL)`,
    [domainId, userId, activeOnly],
  );
  return rows[0] ?? null;
}

/** A reused result whose source is gone counts as queued: requestSnapshot puts it back. */
function statusOf(state: SnapshotState | null): SnapshotStatus {
  if (!state?.status || state.snapshot_hostname !== state.hostname) return 'not_eligible';
  return state.status === 'done' && state.runs_domain_id === null ? 'queued' : state.status;
}

/** The result for the card. It holds nothing about the account that a reused result comes from. */
export async function getSnapshotView(userId: string, domainId: string): Promise<SnapshotView> {
  const state = await readState(userId, domainId);
  const status = statusOf(state);
  const hasRuns = status === 'running' || status === 'done';
  const [counts, prompts] = hasRuns
    ? await Promise.all([
        pool.query<{ engine: string; answers: number; mentioned: number }>(
          `SELECT engine, COUNT(*)::int AS answers,
                  (COUNT(*) FILTER (WHERE mentioned))::int AS mentioned
           FROM ai_tracking_runs
           WHERE domain_id = $1 AND kind = 'snapshot' AND ${COUNTED_RUN_SQL}
           GROUP BY engine`,
          [state?.runs_domain_id],
        ),
        pool.query<{ text: string }>(
          `SELECT text FROM ai_tracking_prompts
           WHERE domain_id = $1 AND kind = 'snapshot' ORDER BY created_at, id`,
          [state?.runs_domain_id],
        ),
      ])
    : [{ rows: [] }, { rows: [] }];
  const engines = AI_ENGINES.map((engine) => {
    const row = counts.rows.find((r) => r.engine === engine);
    return { engine, answers: row?.answers ?? 0, mentioned: row?.mentioned ?? 0 };
  });
  return {
    status,
    answers: engines.reduce((sum, e) => sum + e.answers, 0),
    mentioned: engines.reduce((sum, e) => sum + e.mentioned, 0),
    engines,
    prompts: prompts.rows.map((r) => r.text),
  };
}

// --- Request --------------------------------------------------------------------

function isOnHost(url: string, hostname: string): boolean {
  try {
    return normalizeHostname(url) === hostname;
  } catch {
    return false;
  }
}

/** The user has a complete page report with text on the host: the prompts are made from that text. */
async function hasReportOn(userId: string, hostname: string): Promise<boolean> {
  const { rows } = await pool.query<{ url: string }>(
    `SELECT DISTINCT url FROM analysis_reports
     WHERE user_id = $1 AND status = 'complete' AND markdown_content <> ''
       AND strpos(lower(url), $2) > 0`,
    [userId, hostname],
  );
  return rows.some(({ url }) => isOnHost(url, hostname));
}

/** The report is complete, has text, is on the host, and belongs to the user or to nobody (a visitor's scan). */
async function isUsableReport(
  userId: string,
  reportId: string,
  hostname: string,
): Promise<boolean> {
  const { rows } = await pool.query<{ url: string }>(
    `SELECT url FROM analysis_reports WHERE id = $1 AND (user_id = $2 OR user_id IS NULL)
       AND status = 'complete' AND markdown_content <> ''`,
    [reportId, userId],
  );
  return rows.some(({ url }) => isOnHost(url, hostname));
}

/** Adds the row: done when a recent result of the host exists (no mail is due then), else queued. Null: there is a row already. */
async function insertSnapshot(
  userId: string,
  domainId: string,
  hostname: string,
  now: Date,
  reportId: string | null,
): Promise<SnapshotStatus | null> {
  const { rows } = await pool.query<{ status: SnapshotStatus }>(
    `INSERT INTO ai_snapshots
       (user_id, domain_id, hostname, status, reused_from_user_id, requested_at, completed_at,
        report_id, notified_at)
     SELECT $1, $2, $3, CASE WHEN src.user_id IS NULL THEN 'queued' ELSE 'done' END, src.user_id,
            $4::timestamptz, CASE WHEN src.user_id IS NULL THEN NULL ELSE $4::timestamptz END,
            $6::uuid, CASE WHEN src.user_id IS NULL THEN NULL ELSE $4::timestamptz END
     FROM (SELECT 1) one LEFT JOIN (
       SELECT user_id FROM ai_snapshots
       WHERE hostname = $3 AND status = 'done' AND reused_from_user_id IS NULL
         AND completed_at >= $5
       ORDER BY completed_at DESC LIMIT 1) src ON TRUE
     ON CONFLICT (user_id) DO NOTHING
     RETURNING status`,
    [userId, domainId, hostname, now, reusableSince(now), reportId],
  );
  return rows[0]?.status ?? null;
}

/** Puts a reused snapshot back in the queue when the snapshot of its source account is gone. */
async function requeueWithoutSource(userId: string): Promise<void> {
  await pool.query(
    `UPDATE ai_snapshots s SET status = 'queued', reused_from_user_id = NULL, completed_at = NULL,
       notified_at = NULL
     WHERE s.user_id = $1 AND s.status = 'done' AND s.reused_from_user_id IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM ai_snapshots src
         WHERE src.user_id = s.reused_from_user_id AND src.hostname = s.hostname
           AND src.status = 'done' AND src.reused_from_user_id IS NULL)`,
    [userId],
  );
}

/** A snapshot that never started on a removed domain used nothing, so the account keeps its one snapshot. */
async function dropAbandoned(userId: string): Promise<void> {
  await pool.query(
    `DELETE FROM ai_snapshots s USING domains d
     WHERE s.user_id = $1 AND s.status = 'queued'
       AND d.id = s.domain_id AND d.archived_at IS NOT NULL`,
    [userId],
  );
}

/**
 * Asks for the one free snapshot of the account and returns its status. A call
 * for an account that has one only reads it. 'not_eligible': the domain is not a
 * live domain of the user, the plan has the tracking, there is no complete page
 * report with text on the hostname, or the one snapshot was for another hostname.
 * With `reportId`, only that report counts, and its page gives the prompts.
 */
export async function requestSnapshot(
  userId: string,
  domainId: string,
  now: Date = new Date(),
  reportId?: string,
): Promise<SnapshotStatus> {
  const state = await readState(userId, domainId, true);
  if (!state) return 'not_eligible';
  if (state.abandoned) await dropAbandoned(userId);
  else if (state.status) {
    const status = statusOf(state);
    if (state.status === 'done' && status === 'queued') await requeueWithoutSource(userId);
    return status;
  }
  if (hasTracking(state)) return 'not_eligible';
  const hasPage = reportId
    ? await isUsableReport(userId, reportId, state.hostname)
    : await hasReportOn(userId, state.hostname);
  if (!hasPage) return 'not_eligible';
  const inserted = await insertSnapshot(userId, domainId, state.hostname, now, reportId ?? null);
  // Null: another request was first, so its row is the answer.
  return inserted ?? statusOf(await readState(userId, domainId, true));
}
