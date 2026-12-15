/**
 * Stores the result of a submitted run: the facts, the answer text, the cited
 * URLs and the charge. Both functions act only on a run in status 'submitted',
 * so a double poll stores and charges nothing twice.
 */
import type { PoolClient } from '@neondatabase/serverless';
import { pool } from '../../db';
import type { AiRunKind } from '../../../shared/aiTracking';
import { isCited, isMentioned, sourceHost } from './analysis';
import { recordCharge } from './spend';
import { inTransaction } from './transaction';
import { isEmptyAnswer, type VendorAnswer } from './vendors/types';

/** A longer URL can break the unique index on ai_source_urls.url. */
const MAX_SOURCE_URL_CHARS = 2048;
/** The size of ai_source_urls.host. */
const MAX_HOST_CHARS = 253;
const MAX_ERROR_CHARS = 120;

export interface RecordedRun {
  domainId: string;
  runDate: string;
  kind: AiRunKind;
}

export interface FailureOptions {
  now?: Date;
  /** The vendor task that failed. Leave it out after a failed submit, which gives no task id. */
  taskId?: string;
  /** The credits of a paid task whose answer cannot be read. Over 0: charged, and no retry. */
  creditsCharged?: number;
}

interface LockedRun {
  domain_id: string;
  run_date: string;
  kind: AiRunKind;
  status: string;
  vendor_task_id: string | null;
  attempts: number;
  hostname: string;
  brand_names: string[] | null;
}

interface StorableSource {
  position: number;
  url: string;
  host: string;
  label: string | null;
}

/** Postgres text cannot hold the NUL character. */
function stripNul(value: string): string {
  return value.replaceAll('\u0000', '');
}

function cleanAnswer(answer: VendorAnswer): VendorAnswer {
  return {
    ...answer,
    text: stripNul(answer.text),
    entities: answer.entities.map(stripNul),
    sources: answer.sources.map((s) => ({
      position: s.position,
      url: stripNul(s.url),
      label: s.label === null ? null : stripNul(s.label),
    })),
  };
}

/** The URL with a lowercase scheme and host and without a fragment, or null when it cannot be stored. */
function toStorable(source: VendorAnswer['sources'][number]): StorableSource | null {
  const host = sourceHost(source.url);
  if (host === null || host.length > MAX_HOST_CHARS) return null;
  const parsed = new URL(source.url);
  parsed.hash = '';
  if (parsed.href.length > MAX_SOURCE_URL_CHARS) return null;
  return { position: source.position, url: parsed.href, host, label: source.label };
}

/** Each URL once, with the first label that is not null. */
function distinctUrls(sources: readonly StorableSource[]): StorableSource[] {
  const byUrl = new Map<string, StorableSource>();
  for (const source of sources) {
    const seen = byUrl.get(source.url);
    if (!seen || (seen.label === null && source.label !== null)) byUrl.set(source.url, source);
  }
  return [...byUrl.values()];
}

/**
 * Stores the cited URLs and their positions. Returns the positions stored.
 * All transactions insert the URLs in the same order, so 2 answers that share
 * new URLs wait for each other and cannot deadlock. The second statement sees
 * the URLs that another transaction committed in the meantime.
 */
async function storeSources(
  client: PoolClient,
  runId: string,
  answer: VendorAnswer,
): Promise<number> {
  const sources = answer.sources.map(toStorable).filter((s) => s !== null);
  if (sources.length === 0) return 0;
  const urls = distinctUrls(sources);
  await client.query(
    `INSERT INTO ai_source_urls (url, host, first_label)
     SELECT u.url, u.host, u.label FROM unnest($1::text[], $2::text[], $3::text[]) AS u(url, host, label)
     ORDER BY u.url COLLATE "C"
     ON CONFLICT (url) DO NOTHING`,
    [urls.map((u) => u.url), urls.map((u) => u.host), urls.map((u) => u.label)],
  );
  const { rowCount } = await client.query(
    `INSERT INTO ai_answer_sources (run_id, position, source_url_id)
     SELECT $1, c.position, s.id FROM unnest($2::int[], $3::text[]) AS c(position, url)
     JOIN ai_source_urls s ON s.url = c.url
     ON CONFLICT (run_id, position) DO NOTHING`,
    [runId, sources.map((s) => s.position), sources.map((s) => s.url)],
  );
  return rowCount ?? 0;
}

async function storeDone(
  client: PoolClient,
  runId: string,
  run: LockedRun,
  answer: VendorAnswer,
  now: Date,
): Promise<void> {
  const shown = answer.aioPresent !== false;
  const mentioned = shown && isMentioned(answer.text, run.brand_names ?? []);
  const cited = shown && isCited(answer.sources, run.hostname);
  await client.query('INSERT INTO ai_answer_texts (run_id, text) VALUES ($1, $2)', [
    runId,
    answer.text,
  ]);
  const sourceCount = await storeSources(client, runId, answer);
  await client.query(
    `UPDATE ai_tracking_runs
     SET status = 'done', completed_at = $2, credits_charged = credits_charged + $3,
         credits_reserved = 0, lease_until = NULL, error = NULL,
         mentioned = $4, cited = $5, aio_present = $6, empty_answer = $7,
         source_count = $8, entities = $9
     WHERE id = $1`,
    [
      runId,
      now,
      answer.creditsCharged,
      mentioned,
      cited,
      answer.aioPresent,
      isEmptyAnswer(answer),
      sourceCount,
      answer.entities,
    ],
  );
}

async function retryEmpty(client: PoolClient, runId: string, credits: number): Promise<void> {
  await client.query(
    `UPDATE ai_tracking_runs
     SET status = 'pending', attempts = 1, credits_charged = credits_charged + $2,
         credits_reserved = 0, vendor_task_id = NULL, submitted_at = NULL, lease_until = NULL
     WHERE id = $1`,
    [runId, credits],
  );
}

/**
 * Stores one answer and its charge in one transaction. An empty first answer
 * is charged and sent once more. `taskId` is the task that was polled. Returns
 * null, and changes nothing, when the run is gone, is not submitted, or waits
 * for another task (a retry).
 */
export async function recordAnswer(
  runId: string,
  taskId: string,
  answer: VendorAnswer,
  now: Date = new Date(),
): Promise<RecordedRun | null> {
  const clean = cleanAnswer(answer);
  return inTransaction(async (client) => {
    const { rows } = await client.query<LockedRun>(
      `SELECT r.domain_id, r.run_date::text AS run_date, r.kind, r.status, r.vendor_task_id, r.attempts,
              d.hostname, p.brand_names
       FROM ai_tracking_runs r
       JOIN domains d ON d.id = r.domain_id
       LEFT JOIN ai_tracking_profiles p ON p.domain_id = r.domain_id
       WHERE r.id = $1
       FOR UPDATE OF r`,
      [runId],
    );
    const run = rows[0];
    if (!run) {
      console.warn(
        `[ai-tracking] answer for run ${runId}, which no longer exists: ${clean.creditsCharged} credits are not in the ledger`,
      );
      return null;
    }
    if (run.status !== 'submitted' || run.vendor_task_id !== taskId) return null;
    if (run.attempts === 0 && isEmptyAnswer(clean)) {
      await retryEmpty(client, runId, clean.creditsCharged);
    } else {
      await storeDone(client, runId, run, clean, now);
    }
    // Last, because every answer of the day waits for the same ledger row.
    await recordCharge(client, now, run.kind, clean.creditsCharged);
    return { domainId: run.domain_id, runDate: run.run_date, kind: run.kind };
  });
}

/**
 * A paid answer that cannot be read: charge it and fail the run at once. When
 * the vendor changes its format, a retry would pay 2 times for every answer.
 */
async function failPaid(
  client: PoolClient,
  params: readonly [runId: string, error: string, now: Date, taskId: string | null],
  credits: number,
): Promise<void> {
  const { rows } = await client.query<{ kind: AiRunKind }>(
    `UPDATE ai_tracking_runs
     SET status = 'failed', completed_at = $3, error = $2, lease_until = NULL,
         credits_reserved = 0, credits_charged = credits_charged + $5
     WHERE id = $1 AND status = 'submitted'
       AND vendor_task_id IS NOT DISTINCT FROM $4::text
     RETURNING kind`,
    [...params, credits],
  );
  if (rows[0]) await recordCharge(client, params[2], rows[0].kind, credits);
}

/**
 * The first failure sends the run once more, the second one is final. One
 * UPDATE locks the row and checks the status, so 2 calls count as one failure.
 * It acts only on the task that failed. Without a task id it acts only on a run
 * without one, so a late submit failure cannot drop a task that is paid. A
 * failure with `creditsCharged` over 0 is charged and final.
 */
export async function recordFailure(
  runId: string,
  error: string,
  opts: FailureOptions = {},
): Promise<void> {
  const { now = new Date(), taskId, creditsCharged = 0 } = opts;
  const params = [runId, stripNul(error).slice(0, MAX_ERROR_CHARS), now, taskId ?? null] as const;
  if (creditsCharged > 0) {
    await inTransaction((client) => failPaid(client, params, creditsCharged));
    return;
  }
  await pool.query(
    `UPDATE ai_tracking_runs
     SET status = CASE WHEN attempts = 0 THEN 'pending' ELSE 'failed' END,
         completed_at = CASE WHEN attempts = 0 THEN NULL ELSE $3::timestamptz END,
         vendor_task_id = CASE WHEN attempts = 0 THEN NULL ELSE vendor_task_id END,
         submitted_at = CASE WHEN attempts = 0 THEN NULL ELSE submitted_at END,
         attempts = GREATEST(attempts, 1),
         error = $2, lease_until = NULL, credits_reserved = 0
     WHERE id = $1 AND status = 'submitted'
       AND vendor_task_id IS NOT DISTINCT FROM $4::text`,
    [...params],
  );
}
