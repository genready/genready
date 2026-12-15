/**
 * The free snapshot: 5 prompts on every engine, once per account. The runs go
 * through the same queue as the paid tracking. The row in ai_snapshots is the
 * state, so every function is safe to repeat and safe with 2 callers.
 *
 * A row with reused_from_user_id has no runs of its own: it shows the runs of
 * that account. Such a row is never a source itself.
 */
import type { PoolClient } from '@neondatabase/serverless';
import { AI_ENGINES, DEFAULT_COUNTRY, SNAPSHOT_PROMPTS } from '../../../shared/aiTracking';
import type { SetupDraft, SnapshotStatus, SnapshotView } from '../../../shared/aiVisibilityTypes';
import { pool } from '../../db';
import { normalizeHostname } from '../domainService';
import { spendLimits, type SpendLimits } from './config';
import { draftSetup, SetupDraftError } from './draft';
import { createTrackingLlm, type TrackingLlm } from './llm';
import { createRunsForDay, errorLabel, hasTracking } from './queue';
import { schedulePatternFor, todayUtc } from './schedule';
import { collectSetupInputs } from './setupInputs';
import { canStartSnapshot, lockSpend, recordSnapshotStart } from './spend';
import { inTransaction } from './transaction';

const REUSE_MS = 30 * 86_400_000;
/** One draft can take 2 minutes, and the next tick waits for it. */
export const MAX_STARTS_PER_CALL = 2;
const RETRY_MS = 30 * 60_000;
const MAX_DRAFT_FAILURES = 3;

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

/** Null when the domain is not a live domain of the user. */
async function readState(userId: string, domainId: string): Promise<SnapshotState | null> {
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
     WHERE d.id = $1 AND d.user_id = $2 AND d.archived_at IS NULL`,
    [domainId, userId],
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
           WHERE domain_id = $1 AND kind = 'snapshot' AND status = 'done'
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

/** The user has a complete page report on the host. */
async function hasReportOn(userId: string, hostname: string): Promise<boolean> {
  const { rows } = await pool.query<{ url: string }>(
    `SELECT DISTINCT url FROM analysis_reports
     WHERE user_id = $1 AND status = 'complete' AND strpos(lower(url), $2) > 0`,
    [userId, hostname],
  );
  return rows.some(({ url }) => isOnHost(url, hostname));
}

/** Adds the row: done when a recent result of the host exists, else queued. Null: there is a row already. */
async function insertSnapshot(
  userId: string,
  domainId: string,
  hostname: string,
  now: Date,
): Promise<SnapshotStatus | null> {
  const { rows } = await pool.query<{ status: SnapshotStatus }>(
    `INSERT INTO ai_snapshots
       (user_id, domain_id, hostname, status, reused_from_user_id, requested_at, completed_at)
     SELECT $1, $2, $3, CASE WHEN src.user_id IS NULL THEN 'queued' ELSE 'done' END, src.user_id,
            $4::timestamptz, CASE WHEN src.user_id IS NULL THEN NULL ELSE $4::timestamptz END
     FROM (SELECT 1) one LEFT JOIN (
       SELECT user_id FROM ai_snapshots
       WHERE hostname = $3 AND status = 'done' AND reused_from_user_id IS NULL
         AND completed_at >= $5
       ORDER BY completed_at DESC LIMIT 1) src ON TRUE
     ON CONFLICT (user_id) DO NOTHING
     RETURNING status`,
    [userId, domainId, hostname, now, new Date(now.getTime() - REUSE_MS)],
  );
  return rows[0]?.status ?? null;
}

/** Puts a reused snapshot back in the queue when the snapshot of its source account is gone. */
async function requeueWithoutSource(userId: string): Promise<void> {
  await pool.query(
    `UPDATE ai_snapshots s SET status = 'queued', reused_from_user_id = NULL, completed_at = NULL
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
 * report on the hostname, or the one snapshot was for another hostname.
 */
export async function requestSnapshot(
  userId: string,
  domainId: string,
  now: Date = new Date(),
): Promise<SnapshotStatus> {
  const state = await readState(userId, domainId);
  if (!state) return 'not_eligible';
  if (state.abandoned) await dropAbandoned(userId);
  else if (state.status) {
    const status = statusOf(state);
    if (state.status === 'done' && status === 'queued') await requeueWithoutSource(userId);
    return status;
  }
  if (hasTracking(state) || !(await hasReportOn(userId, state.hostname))) return 'not_eligible';
  const inserted = await insertSnapshot(userId, domainId, state.hostname, now);
  // Null: another request was first, so its row is the answer.
  return inserted ?? statusOf(await readState(userId, domainId));
}

// --- Process --------------------------------------------------------------------

interface QueuedSnapshot {
  user_id: string;
  domain_id: string;
  plan: string | null;
  role: string;
}

/** Failed starts of the rows that are still queued. Safe to lose: the count starts again. */
const retries = new Map<string, { draftFailures: number; retryAt: number }>();

/** Tests only. */
export function resetSnapshotState(): void {
  retries.clear();
}

const keyOf = (row: QueuedSnapshot) => `${row.user_id}:${row.domain_id}`;

/** Ends the running snapshots that have no open run: done with at least one answer, else failed. */
async function endFinished(now: Date): Promise<void> {
  await pool.query(
    `UPDATE ai_snapshots s
     SET status = CASE WHEN f.answered THEN 'done' ELSE 'failed' END,
         completed_at = CASE WHEN f.answered THEN $1::timestamptz END
     FROM (
       SELECT w.user_id, COALESCE(bool_or(r.status = 'done'), FALSE) AS answered
       FROM ai_snapshots w
       LEFT JOIN ai_tracking_runs r ON r.domain_id = w.domain_id AND r.kind = 'snapshot'
       WHERE w.status = 'running'
       GROUP BY w.user_id
       HAVING COUNT(*) FILTER (WHERE r.status IN ('pending', 'submitted')) = 0) f
     WHERE s.user_id = f.user_id AND s.status = 'running'`,
    [now],
  );
}

/** The rows that can be tried now. A paid owner, a removed domain or a row that waits blocks no other row. */
async function listDue(now: Date): Promise<QueuedSnapshot[]> {
  const { rows } = await pool.query<QueuedSnapshot>(
    `SELECT s.user_id, s.domain_id, u.plan, u.role
     FROM ai_snapshots s
     JOIN users u ON u.id = s.user_id
     JOIN domains d ON d.id = s.domain_id
     WHERE s.status = 'queued' AND d.archived_at IS NULL
     ORDER BY s.requested_at, s.user_id`,
  );
  const queued = new Set(rows.map(keyOf));
  for (const key of retries.keys()) if (!queued.has(key)) retries.delete(key);
  return rows.filter(
    (row) => !hasTracking(row) && (retries.get(keyOf(row))?.retryAt ?? 0) <= now.getTime(),
  );
}

/** Makes the draft profile that the queue and the answers need. An existing one keeps all its values. */
async function ensureProfile(
  client: PoolClient,
  domainId: string,
  draft: SetupDraft,
  now: Date,
): Promise<void> {
  const { schedule, slotMinute } = schedulePatternFor(domainId);
  await client.query(
    `INSERT INTO ai_tracking_profiles AS p
       (domain_id, brand_names, country, language, schedule, slot_minute)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (domain_id) DO UPDATE SET brand_names = EXCLUDED.brand_names, updated_at = $7
     WHERE cardinality(p.brand_names) = 0`,
    [domainId, draft.brandNames, DEFAULT_COUNTRY, draft.language, schedule, slotMinute, now],
  );
}

async function insertPrompts(
  client: PoolClient,
  domainId: string,
  { prompts }: SetupDraft,
  now: Date,
): Promise<void> {
  await client.query(
    `INSERT INTO ai_tracking_prompts
       (domain_id, text, search_query, "group", branded, source, kind, created_at)
     SELECT $1, t.text, t.search_query, t.grp, t.branded, t.source, 'snapshot', $7
     FROM unnest($2::text[], $3::text[], $4::text[], $5::boolean[], $6::text[])
       AS t(text, search_query, grp, branded, source)`,
    [
      domainId,
      prompts.map((p) => p.text),
      prompts.map((p) => p.searchQuery),
      prompts.map((p) => p.group),
      prompts.map((p) => p.branded),
      prompts.map((p) => p.source),
      now,
    ],
  );
}

/**
 * The start in the transaction of the caller. It does nothing when the row is
 * not queued any more, another worker starts it now, or a limit is reached: in
 * the last case the row stays queued.
 */
async function storeStart(
  client: PoolClient,
  row: QueuedSnapshot,
  draft: SetupDraft,
  now: Date,
  limits: SpendLimits,
): Promise<void> {
  // The domain before its snapshot, the same order as a domain delete: no deadlock.
  const { rows: owners } = await client.query<{ plan: string | null; role: string }>(
    `SELECT u.plan, u.role FROM domains d JOIN users u ON u.id = d.user_id
     WHERE d.id = $1 AND d.archived_at IS NULL FOR KEY SHARE OF d`,
    [row.domain_id],
  );
  if (!owners[0] || hasTracking(owners[0])) return;
  const { rows: locked } = await client.query(
    `SELECT user_id FROM ai_snapshots
     WHERE user_id = $1 AND domain_id = $2 AND status = 'queued' FOR UPDATE SKIP LOCKED`,
    [row.user_id, row.domain_id],
  );
  if (locked.length === 0) return;
  await lockSpend(client);
  if (!(await canStartSnapshot(client, now, limits))) return;
  await ensureProfile(client, row.domain_id, draft, now);
  await insertPrompts(client, row.domain_id, draft, now);
  await createRunsForDay(row.domain_id, todayUtc(now), 'snapshot', client);
  await client.query(`UPDATE ai_snapshots SET status = 'running' WHERE user_id = $1`, [
    row.user_id,
  ]);
  // Last, because every answer of the day waits for the same ledger row.
  await recordSnapshotStart(client, now);
}

/**
 * The row stays queued and waits, so an outage of the LLM does not use up the
 * only snapshot of the account. Only the third draft error fails it.
 */
async function handleStartError(row: QueuedSnapshot, err: unknown, now: Date): Promise<void> {
  const before = retries.get(keyOf(row))?.draftFailures ?? 0;
  const draftFailures = before + (err instanceof SetupDraftError ? 1 : 0);
  retries.set(keyOf(row), { draftFailures, retryAt: now.getTime() + RETRY_MS });
  console.error(
    `[ai-tracking] the snapshot of domain ${row.domain_id} did not start: ${errorLabel(err)}`,
  );
  if (draftFailures < MAX_DRAFT_FAILURES) return;
  await pool.query(
    `UPDATE ai_snapshots SET status = 'failed'
     WHERE user_id = $1 AND domain_id = $2 AND status = 'queued'`,
    [row.user_id, row.domain_id],
  );
}

async function startSnapshot(
  row: QueuedSnapshot,
  llm: TrackingLlm,
  now: Date,
  limits: SpendLimits,
): Promise<void> {
  try {
    const inputs = await collectSetupInputs(row.user_id, row.domain_id, {
      useSearchConsole: false,
    });
    // Another account can see these prompts, so the private name of the domain stays out.
    const publicInputs = { ...inputs, displayName: null };
    const draft = await draftSetup(publicInputs, llm, SNAPSHOT_PROMPTS);
    await inTransaction((client) => storeStart(client, row, draft, now, limits));
  } catch (err) {
    await handleStartError(row, err, now);
  }
}

/**
 * Ends the finished snapshots, then starts the oldest waiting ones while the
 * spend allows it. A row that reaches a limit stays queued for a later call.
 */
export async function processSnapshots(now: Date): Promise<void> {
  await endFinished(now);
  const llm = createTrackingLlm();
  if (!llm) return;
  const limits = spendLimits();
  const due = await listDue(now);
  for (const row of due.slice(0, MAX_STARTS_PER_CALL)) {
    // Before the LLM too, so a full day costs no LLM calls.
    if (!(await inTransaction((client) => canStartSnapshot(client, now, limits)))) return;
    await startSnapshot(row, llm, now, limits);
  }
}
