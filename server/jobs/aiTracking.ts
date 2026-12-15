/**
 * The AI visibility tracking job. Every 2 minutes one tick plans the due runs,
 * claims waiting runs and submits them to the vendor, polls the results, ends
 * old runs and updates the weekly totals.
 *
 * The queue is the database, so a tick can stop at any point: a claimed run is
 * claimed again when its lease is over, with the same idempotency key. Memory
 * holds only what is safe to lose: the pause of the submits, and the weeks
 * whose totals are due (the first tick of a process makes them again).
 */
import type { AiRunKind } from '../../shared/aiTracking';
import { weekStartOf } from '../services/aiTracking/analysis';
import { recordAnswer, recordFailure, type RecordedRun } from '../services/aiTracking/answers';
import { aiTrackingState, spendLimits, workerMode } from '../services/aiTracking/config';
import {
  claimRuns,
  errorLabel,
  expireStale,
  listPollable,
  markSubmitted,
  planDueRuns,
  releaseRuns,
  type ClaimedRun,
  type PollableRun,
} from '../services/aiTracking/queue';
import { addDays, todayUtc } from '../services/aiTracking/schedule';
import { maybeSendSpendAlert } from '../services/aiTracking/spend';
import {
  listWeeksWithAnswers,
  recomputeWeek,
  type DomainWeek,
} from '../services/aiTracking/totals';
import { createCloroVendor } from '../services/aiTracking/vendors/cloro';
import {
  VendorError,
  type AnswerVendor,
  type VendorSubmitResult,
  type VendorTask,
} from '../services/aiTracking/vendors/types';
import { sendOpsAlert } from '../services/opsAlert';

export const TICK_MS = 2 * 60 * 1000;
export const CLAIM_LIMIT = 500;
export const POLL_LIMIT = 200;
export const POLL_CONCURRENCY = 10;
/** The vendor runs a higher number first. A person waits for a snapshot. */
export const SNAPSHOT_PRIORITY = 5;
export const TRACK_PRIORITY = 1;
/** Parallel writes of submit results. The pool has 20 connections for the whole server. */
const STORE_CONCURRENCY = 5;

let running = false;
/** The UTC day on which no more batches are sent, or null. */
let submitsPausedOn: string | null = null;
let repairListed = false;
/** Weeks whose totals are not up to date, by domain and week. A failed recompute stays here. */
const dueWeeks = new Map<string, DomainWeek>();

/** Tests only. */
export function resetAiTrackingJobState(): void {
  running = false;
  submitsPausedOn = null;
  repairListed = false;
  dueWeeks.clear();
}

/** The kind of a vendor error, else the code or the class. Never the message. */
function labelOf(err: unknown): string {
  return err instanceof VendorError ? err.kind : errorLabel(err);
}

function logError(what: string, err: unknown): void {
  console.error(`[ai-tracking] ${what} failed: ${labelOf(err)}`);
}

/** Runs one part of the tick. An error is logged, and the next part still runs. */
async function attempt(what: string, fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn();
  } catch (err) {
    logError(what, err);
  }
}

/** Runs `fn` for each item, at most `limit` at the same time. `fn` must not throw. */
async function forEachLimited<T>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  const shared = items.values();
  const worker = async () => {
    for (const item of shared) await fn(item);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

// --- Submit -------------------------------------------------------------------

function priorityOf(kind: AiRunKind): number {
  return kind === 'snapshot' ? SNAPSHOT_PRIORITY : TRACK_PRIORITY;
}

function toTask(run: ClaimedRun): VendorTask {
  return {
    key: run.idempotencyKey,
    engine: run.engine,
    prompt: run.promptText,
    searchQuery: run.searchQuery,
    country: run.country,
    language: run.language,
    priority: priorityOf(run.kind),
  };
}

async function storeSubmitResults(
  runs: readonly ClaimedRun[],
  results: readonly VendorSubmitResult[],
  now: Date,
): Promise<void> {
  const resultByKey = new Map(results.map((r) => [r.key, r]));
  const withoutResult: string[] = [];
  await forEachLimited(runs, STORE_CONCURRENCY, async ({ runId, idempotencyKey }) => {
    const result = resultByKey.get(idempotencyKey);
    // The vendor may have accepted the task. A released run keeps its key, so it is paid once.
    if (!result || (!result.ok && result.error === 'missing_result')) {
      withoutResult.push(runId);
      return;
    }
    await attempt(`the submit result of run ${runId}`, () =>
      result.ok
        ? markSubmitted(runId, result.taskId, idempotencyKey)
        : recordFailure(runId, result.error, { now }),
    );
  });
  if (withoutResult.length > 0) {
    console.warn(`[ai-tracking] the vendor gave no result for ${withoutResult.length} run(s)`);
    await releaseRuns(withoutResult);
  }
}

/**
 * The batch failed as a whole. Rows that are not released here are claimed
 * again with the same key when their lease is over.
 */
async function handleSubmitError(err: unknown, runIds: string[], now: Date): Promise<void> {
  logError(`the submit of ${runIds.length} run(s)`, err);
  const kind = err instanceof VendorError ? err.kind : 'other';
  if (kind === 'out_of_credits' || kind === 'auth') submitsPausedOn = todayUtc(now);
  if (kind === 'rate_limited' || kind === 'unavailable' || kind === 'out_of_credits') {
    await attempt('the release of the batch', () => releaseRuns(runIds));
  }
  if (kind === 'out_of_credits') await maybeSendSpendAlert('capped', now);
  if (kind === 'auth') {
    // The pause makes this one mail per process and UTC day.
    await sendOpsAlert(
      'AI tracking: the cloro API key is rejected',
      'cloro rejected the API key (401). AI tracking sends no prompts until the next UTC day.\nCheck CLORO_API_KEY in .env, then restart the server.',
    );
  }
}

async function submitWaiting(vendor: AnswerVendor, now: Date): Promise<void> {
  // A claim takes reservations, so a pause also stops the claims.
  if (submitsPausedOn === todayUtc(now)) return;
  const { runs } = await claimRuns(now, CLAIM_LIMIT, spendLimits());
  if (runs.length === 0) return;
  let results: VendorSubmitResult[];
  try {
    results = await vendor.submit(runs.map(toTask));
  } catch (err) {
    const runIds = runs.map((r) => r.runId);
    await handleSubmitError(err, runIds, now);
    return;
  }
  await storeSubmitResults(runs, results, now);
}

// --- Poll ---------------------------------------------------------------------

function addDueWeek(week: DomainWeek): void {
  dueWeeks.set(`${week.domainId}:${week.weekStart}`, week);
}

async function pollRun(
  vendor: AnswerVendor,
  { runId, taskId }: PollableRun,
  now: Date,
): Promise<RecordedRun | null> {
  const result = await vendor.poll(taskId);
  if (result.state === 'completed') return recordAnswer(runId, taskId, result.answer, now);
  if (result.state === 'failed') {
    const { error, creditsCharged } = result;
    await recordFailure(runId, error, { now, taskId, creditsCharged });
  }
  return null;
}

function stopsPolling(err: unknown): boolean {
  return (
    err instanceof VendorError && (err.kind === 'rate_limited' || err.kind === 'out_of_credits')
  );
}

async function pollSubmitted(vendor: AnswerVendor, now: Date): Promise<void> {
  const runs = await listPollable(now, POLL_LIMIT);
  let stopped = false;
  await forEachLimited(runs, POLL_CONCURRENCY, async (run) => {
    if (stopped) return;
    try {
      const recorded = await pollRun(vendor, run, now);
      if (recorded?.kind !== 'track') return;
      addDueWeek({ domainId: recorded.domainId, weekStart: weekStartOf(recorded.runDate) });
    } catch (err) {
      const stop = stopsPolling(err);
      // The polls that were open at the stop fail in the same way: one line is enough.
      if (!(stop && stopped)) logError(`the poll of run ${run.runId}`, err);
      stopped ||= stop;
    }
  });
}

// --- Totals -------------------------------------------------------------------

/**
 * A crash between an answer and its recompute leaves old totals, and no later
 * answer repairs the last one of a week. So the first tick of a process makes
 * this week and the last one again (a run ends at most 3 days after its date).
 */
async function listRepairWeeks(now: Date): Promise<void> {
  if (repairListed) return;
  const thisWeek = weekStartOf(now);
  const weeks = await listWeeksWithAnswers([addDays(thisWeek, -7), thisWeek]);
  weeks.forEach(addDueWeek);
  repairListed = true;
}

/** One at a time: a repair after a restart must not take the connections of the server. */
async function updateTotals(): Promise<void> {
  for (const [key, { domainId, weekStart }] of [...dueWeeks]) {
    await attempt(`the weekly total of domain ${domainId}`, async () => {
      await recomputeWeek(domainId, weekStart);
      dueWeeks.delete(key);
    });
  }
}

// --- Tick ---------------------------------------------------------------------

async function runSteps(vendor: AnswerVendor, now: Date): Promise<void> {
  await attempt('the plan step', () => planDueRuns(now));
  await attempt('the submit step', () => submitWaiting(vendor, now));
  await attempt('the poll step', () => pollSubmitted(vendor, now));
  await attempt('the expire step', () => expireStale(now));
  await attempt('the list of weeks to repair', () => listRepairWeeks(now));
  await updateTotals();
}

/**
 * One tick. Does nothing while tracking is off or while the previous tick
 * still runs. The steps are independent: an error in one is logged.
 */
export async function tickAiTracking(
  now: Date = new Date(),
  deps: { vendor?: AnswerVendor } = {},
): Promise<void> {
  if (running || aiTrackingState() !== 'enabled') return;
  running = true;
  try {
    const apiKey = process.env.CLORO_API_KEY?.trim() ?? '';
    await runSteps(deps.vendor ?? createCloroVendor({ apiKey }), now);
  } finally {
    running = false;
  }
}

/** Starts the timer in this process. The first tick runs at once and does not block the caller. */
export function startAiTrackingJob(): void {
  if (aiTrackingState() !== 'enabled' || workerMode() !== 'inline') return;
  const tick = () => void tickAiTracking().catch((err) => logError('the tick', err));
  console.warn('[ai-tracking] job started');
  tick();
  setInterval(tick, TICK_MS).unref();
}
