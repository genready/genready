/**
 * The worker side of the free snapshot: end the finished ones, reuse recent
 * results, and start the waiting ones. Safe with 2 workers at the same time.
 * snapshot.ts has the request and the result.
 *
 * One hostname gets at most one new snapshot in 30 days: while one runs, the
 * other waiting rows of the hostname wait for its result.
 */
import type { PoolClient } from '../../dbTypes';
import { DEFAULT_COUNTRY, SNAPSHOT_PROMPTS } from '../../../shared/aiTracking';
import type { SetupDraft } from '../../../shared/aiVisibilityTypes';
import { pool } from '../../db';
import { COUNTED_RUN_SQL } from './analysis';
import { spendLimits, type SpendLimits } from './config';
import { draftSetup, SetupDraftError } from './draft';
import { createTrackingLlm, type TrackingLlm } from './llm';
import { createRunsForDay, errorLabel, hasTracking } from './queue';
import { schedulePatternFor, todayUtc } from './schedule';
import { collectSetupInputs } from './setupInputs';
import { reusableSince } from './snapshot';
import { notifyFinished } from './snapshotEmail';
import { canStartSnapshot, lockSpend, recordSnapshotStart } from './spend';
import { inTransaction } from './transaction';

/** One draft can take 2 minutes, and the next tick waits for it. */
export const MAX_STARTS_PER_CALL = 2;
const RETRY_MS = 30 * 60_000;
const MAX_UNUSABLE_DRAFTS = 3;

interface QueuedSnapshot {
  user_id: string;
  domain_id: string;
  hostname: string;
  report_id: string | null;
  plan: string | null;
  role: string;
}

/** Failed starts of the rows that are still queued. Safe to lose: the count starts again. */
const retries = new Map<string, { unusableDrafts: number; retryAt: number }>();

/** Tests only. */
export function resetSnapshotState(): void {
  retries.clear();
}

const keyOf = (row: QueuedSnapshot) => `${row.user_id}:${row.domain_id}`;

// --- Without a start --------------------------------------------------------------

/** Ends the running snapshots that have no open run: done with at least one counted answer, else failed. */
async function endFinished(now: Date): Promise<void> {
  await pool.query(
    `UPDATE ai_snapshots s
     SET status = CASE WHEN f.answered THEN 'done' ELSE 'failed' END,
         completed_at = CASE WHEN f.answered THEN $1::timestamptz END
     FROM (
       SELECT w.user_id, EXISTS (
         SELECT 1 FROM ai_tracking_runs
         WHERE domain_id = w.domain_id AND kind = 'snapshot' AND ${COUNTED_RUN_SQL}) AS answered
       FROM ai_snapshots w
       WHERE w.status = 'running' AND NOT EXISTS (
         SELECT 1 FROM ai_tracking_runs r
         WHERE r.domain_id = w.domain_id AND r.kind = 'snapshot'
           AND r.status IN ('pending', 'submitted'))) f
     WHERE s.user_id = f.user_id AND s.status = 'running'`,
    [now],
  );
}

/**
 * Gives the waiting rows the recent result of their hostname. It costs nothing,
 * so no limit stops it. The fixed order and SKIP LOCKED prevent a deadlock.
 */
async function reuseResults(now: Date): Promise<void> {
  await pool.query(
    `WITH src AS (
       SELECT DISTINCT ON (hostname) hostname, user_id FROM ai_snapshots
       WHERE status = 'done' AND reused_from_user_id IS NULL AND completed_at >= $2
       ORDER BY hostname, completed_at DESC
     ), waiting AS (
       SELECT s.user_id, src.user_id AS source_id
       FROM ai_snapshots s
       JOIN src ON src.hostname = s.hostname
       JOIN domains d ON d.id = s.domain_id
       WHERE s.status = 'queued' AND d.archived_at IS NULL
       ORDER BY s.user_id FOR UPDATE OF s SKIP LOCKED
     )
     UPDATE ai_snapshots s
     SET status = 'done', reused_from_user_id = waiting.source_id, completed_at = $1
     FROM waiting WHERE s.user_id = waiting.user_id`,
    [now, reusableSince(now)],
  );
}

/**
 * The rows that can be tried now, the oldest first. A paid owner, a removed
 * domain, a row that waits for a retry and a hostname that runs now block no
 * other row.
 */
async function listDue(now: Date): Promise<QueuedSnapshot[]> {
  const { rows } = await pool.query<QueuedSnapshot & { host_runs: boolean }>(
    `SELECT s.user_id, s.domain_id, s.hostname, s.report_id, u.plan, u.role,
            EXISTS (SELECT 1 FROM ai_snapshots o
                    WHERE o.hostname = s.hostname AND o.status = 'running') AS host_runs
     FROM ai_snapshots s
     JOIN users u ON u.id = s.user_id
     JOIN domains d ON d.id = s.domain_id
     WHERE s.status = 'queued' AND d.archived_at IS NULL AND d.paused_at IS NULL
     ORDER BY s.requested_at, s.user_id`,
  );
  const queued = new Set(rows.map(keyOf));
  for (const key of retries.keys()) if (!queued.has(key)) retries.delete(key);
  return rows.filter(
    (row) =>
      !row.host_runs &&
      !hasTracking(row) &&
      (retries.get(keyOf(row))?.retryAt ?? 0) <= now.getTime(),
  );
}

/** The snapshot of another account that makes a new one of this hostname needless: a recent result, or one that runs. */
async function findSameHost(
  client: Pick<PoolClient, 'query'>,
  row: QueuedSnapshot,
  now: Date,
): Promise<{ user_id: string; status: 'done' | 'running' } | null> {
  const { rows } = await client.query<{ user_id: string; status: 'done' | 'running' }>(
    `SELECT o.user_id, o.status FROM ai_snapshots o
     WHERE o.hostname = $1 AND o.user_id <> $2
       AND (o.status = 'running'
         OR (o.status = 'done' AND o.reused_from_user_id IS NULL AND o.completed_at >= $3))
     ORDER BY (o.status = 'done') DESC, o.completed_at DESC LIMIT 1`,
    [row.hostname, row.user_id, reusableSince(now)],
  );
  return rows[0] ?? null;
}

// --- Start ------------------------------------------------------------------------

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
 * The start in the transaction of the caller. The row stays queued when a limit
 * is reached or the hostname runs now. It becomes done when the hostname has a
 * result by now. Nothing happens when the row is not queued any more or another
 * worker starts it now.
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
     WHERE d.id = $1 AND d.archived_at IS NULL AND d.paused_at IS NULL FOR KEY SHARE OF d`,
    [row.domain_id],
  );
  if (!owners[0] || hasTracking(owners[0])) return;
  const { rows: locked } = await client.query(
    `SELECT user_id FROM ai_snapshots
     WHERE user_id = $1 AND domain_id = $2 AND status = 'queued' FOR UPDATE SKIP LOCKED`,
    [row.user_id, row.domain_id],
  );
  if (locked.length === 0) return;
  // All starts wait here for each other, so 2 rows of one hostname cannot both pass.
  await lockSpend(client);
  const sameHost = await findSameHost(client, row, now);
  if (sameHost?.status === 'done') {
    await client.query(
      `UPDATE ai_snapshots SET status = 'done', reused_from_user_id = $2, completed_at = $3
       WHERE user_id = $1`,
      [row.user_id, sameHost.user_id, now],
    );
  }
  if (sameHost || !(await canStartSnapshot(client, now, limits))) return;
  await ensureProfile(client, row.domain_id, draft, now);
  await insertPrompts(client, row.domain_id, draft, now);
  await createRunsForDay(row.domain_id, todayUtc(now), 'snapshot', client);
  await client.query(`UPDATE ai_snapshots SET status = 'running' WHERE user_id = $1`, [
    row.user_id,
  ]);
  // Last, because every answer of the day waits for the same ledger row.
  await recordSnapshotStart(client, now);
}

/** There is no text to make prompts from. Nothing was spent, so the account can ask again after a scan. */
async function dropWithoutText(row: QueuedSnapshot): Promise<void> {
  await pool.query(
    `DELETE FROM ai_snapshots WHERE user_id = $1 AND domain_id = $2 AND status = 'queued'`,
    [row.user_id, row.domain_id],
  );
  console.warn(`[ai-tracking] the snapshot of domain ${row.domain_id} was dropped: no page text`);
}

/**
 * The row stays queued and waits. Only an answer that cannot be used counts,
 * and the third one fails the snapshot: an outage must not use up the only
 * snapshot of an account.
 */
async function handleStartError(row: QueuedSnapshot, err: unknown, now: Date): Promise<void> {
  const unusable = err instanceof SetupDraftError && !err.requestFailed;
  const unusableDrafts = (retries.get(keyOf(row))?.unusableDrafts ?? 0) + (unusable ? 1 : 0);
  retries.set(keyOf(row), { unusableDrafts, retryAt: now.getTime() + RETRY_MS });
  console.error(
    `[ai-tracking] the snapshot of domain ${row.domain_id} did not start: ${errorLabel(err)}`,
  );
  if (unusableDrafts < MAX_UNUSABLE_DRAFTS) return;
  await pool.query(
    `UPDATE ai_snapshots SET status = 'failed'
     WHERE user_id = $1 AND domain_id = $2 AND status = 'queued'`,
    [row.user_id, row.domain_id],
  );
}

type Outcome = 'tried' | 'no_text' | 'llm_down';

async function startSnapshot(
  row: QueuedSnapshot,
  llm: TrackingLlm,
  now: Date,
  limits: SpendLimits,
): Promise<Outcome> {
  try {
    const inputs = await collectSetupInputs(row.user_id, row.domain_id, {
      useSearchConsole: false,
      ...(row.report_id ? { reportId: row.report_id } : {}),
    });
    if (inputs.pages.length === 0) {
      await dropWithoutText(row);
      return 'no_text';
    }
    // Another account can see these prompts, so the private name of the domain stays out.
    const publicInputs = { ...inputs, displayName: null };
    const draft = await draftSetup(publicInputs, llm, SNAPSHOT_PROMPTS);
    await inTransaction((client) => storeStart(client, row, draft, now, limits));
    return 'tried';
  } catch (err) {
    await handleStartError(row, err, now);
    return err instanceof SetupDraftError && err.requestFailed ? 'llm_down' : 'tried';
  }
}

/** Starts the oldest waiting rows, each hostname once, at most MAX_STARTS_PER_CALL drafts. */
async function startWaiting(llm: TrackingLlm, now: Date): Promise<void> {
  const limits = spendLimits();
  const hasRoom = () => inTransaction((client) => canStartSnapshot(client, now, limits));
  // Before the rows and the LLM: a day at its limit loads nothing and costs no LLM call.
  if (!(await hasRoom())) return;
  const triedHosts = new Set<string>();
  let drafts = 0;
  for (const row of await listDue(now)) {
    if (triedHosts.has(row.hostname)) continue;
    triedHosts.add(row.hostname);
    if (drafts > 0 && !(await hasRoom())) return;
    // Another worker can be faster. The next call gives this row the result.
    if (await findSameHost(pool, row, now)) continue;
    const outcome = await startSnapshot(row, llm, now, limits);
    // The next request would fail too.
    if (outcome === 'llm_down') return;
    if (outcome === 'tried') drafts += 1;
    if (drafts >= MAX_STARTS_PER_CALL) return;
  }
}

/**
 * Ends the finished snapshots, gives waiting rows the recent result of their
 * hostname, mails the results, then starts the oldest waiting ones while the spend allows it.
 */
export async function processSnapshots(now: Date): Promise<void> {
  await endFinished(now);
  await reuseResults(now);
  // Before the starts: a draft can take minutes, and a person waits for this mail.
  await notifyFinished(now);
  const llm = createTrackingLlm();
  if (llm) await startWaiting(llm, now);
}
