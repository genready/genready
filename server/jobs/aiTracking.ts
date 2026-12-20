/**
 * The AI visibility tracking job. Every 2 minutes one tick starts the profiles
 * that waited for capacity, plans the due runs, claims waiting runs and submits
 * them to the vendor, polls the results, ends old runs, updates the weekly
 * totals, starts free snapshots and builds the weekly gap lists.
 *
 * The queue is the database, so a tick can stop at any point: a claimed run is
 * claimed again when its lease is over, with the same idempotency key. Memory
 * holds only what is safe to lose: the pause of the submits, and the weeks
 * whose totals are due (the first tick of a process makes them again).
 */
import type { AiRunKind } from '../../shared/aiTracking';
import { buildDueGapLists } from '../services/aiGaps/build';
import { runListenSteps } from '../services/listen/step';
import { checkBriefs } from '../services/aiGaps/prove';
import { weekStartOf } from '../services/aiTracking/analysis';
import { recordAnswer, recordFailure, type RecordedRun } from '../services/aiTracking/answers';
import { aiTrackingState, spendLimits, workerMode } from '../services/aiTracking/config';
import { activateWaitingProfiles } from '../services/aiTracking/profile';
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
import { addDays } from '../services/aiTracking/schedule';
import { processSnapshots } from '../services/aiTracking/snapshotProcess';
import {
  pauseSubmits as pauseVendorSubmits,
  resetSubmitPause,
  submitsPaused,
} from '../services/aiTracking/submitPause';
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
/** So many 'unavailable' polls in one tick mean that the vendor is down. */
const MAX_UNAVAILABLE_POLLS = 5;
/** Limits the time of one tick after a restart. */
export const MAX_RECOMPUTES = 50;
const STUCK_TICK_MS = 15 * 60 * 1000;
const MAX_LABEL_CHARS = 60;
/** Refused for a reason that is not the prompt: the run goes back to the queue with its key. */
const RELEASE_LABELS: ReadonlySet<string> = new Set([
  'missing_result',
  'out_of_credits',
  'try_later',
]);

/** The tick that runs now, or null. */
let current: { startedAt: Date; reported: boolean } | null = null;
let repairListed = false;
/** Weeks with a new answer, by domain and week. */
const answeredWeeks = new Map<string, DomainWeek>();
/** Weeks to make again after a restart or a failed recompute. They wait behind answeredWeeks. */
const repairWeeks = new Map<string, DomainWeek>();

/** Tests only. */
export function resetAiTrackingJobState(): void {
  current = null;
  resetSubmitPause();
  repairListed = false;
  answeredWeeks.clear();
  repairWeeks.clear();
}

/**
 * The kind and the message of a vendor error: that message holds the HTTP status,
 * never the key or a body. For any other error the code or the class, never the message.
 */
function labelOf(err: unknown): string {
  return err instanceof VendorError ? `${err.kind}: ${err.message}` : errorLabel(err);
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

/** Our own label or the code of the vendor, cut and cleaned: the vendor can put any text in it. */
function failureLabel(error: string): string {
  return error.replace(/[^A-Za-z0-9_-]/g, '').slice(0, MAX_LABEL_CHARS) || 'unknown_error';
}

/** One line for all failed runs of one phase of a tick, the most frequent error first. */
function logFailures(phase: 'submit' | 'poll', failures: readonly string[]): void {
  if (failures.length === 0) return;
  const counts = new Map<string, number>();
  for (const label of failures.map(failureLabel)) counts.set(label, (counts.get(label) ?? 0) + 1);
  const parts = [...counts].sort(([, a], [, b]) => b - a).map(([label, n]) => `${label} ${n}`);
  const runs = failures.length === 1 ? '1 run' : `${failures.length} runs`;
  console.warn(`[ai-tracking] ${phase}: ${runs} failed: ${parts.join(', ')}`);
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

/** No more batches on this UTC day. The pause also makes the mail one per process and UTC day. */
async function pauseSubmits(reason: 'out_of_credits' | 'auth', now: Date): Promise<void> {
  pauseVendorSubmits(now);
  if (reason === 'out_of_credits') {
    await sendOpsAlert(
      'AI tracking: no credits at cloro',
      'The cloro account has no credits or its billing is stopped. Add credits at cloro. Tracking is paused until the next UTC day or a restart.',
    );
    return;
  }
  await sendOpsAlert(
    'AI tracking: the cloro API key is rejected',
    'cloro rejected the API key (401). AI tracking sends no prompts until the next UTC day.\nCheck CLORO_API_KEY in .env, then restart the server.',
  );
}

/** Releases the refused runs of one label. The vendor may have accepted the task: the key stays, so it is paid once. */
async function releaseRefused(label: string, runIds: string[]): Promise<void> {
  console.warn(`[ai-tracking] ${runIds.length} run(s) go back to the queue: ${label}`);
  await attempt('the release of refused runs', () => releaseRuns(runIds));
}

async function storeSubmitResults(
  runs: readonly ClaimedRun[],
  results: readonly VendorSubmitResult[],
  now: Date,
): Promise<void> {
  const resultByKey = new Map(results.map((r) => [r.key, r]));
  const outcomes = runs.map((run) => ({
    run,
    result: resultByKey.get(run.idempotencyKey) ?? {
      key: run.idempotencyKey,
      ok: false as const,
      error: 'missing_result',
    },
  }));
  const failures: string[] = [];
  await forEachLimited(outcomes, STORE_CONCURRENCY, async ({ run, result }) => {
    if (!result.ok && RELEASE_LABELS.has(result.error)) return;
    await attempt(`the submit result of run ${run.runId}`, async () => {
      if (result.ok) {
        await markSubmitted(run.runId, result.taskId, run.idempotencyKey);
        return;
      }
      await recordFailure(run.runId, result.error, { now });
      failures.push(result.error);
    });
  });
  logFailures('submit', failures);
  for (const label of RELEASE_LABELS) {
    const refused = outcomes.filter(({ result }) => !result.ok && result.error === label);
    if (refused.length === 0) continue;
    const runIds = refused.map(({ run }) => run.runId);
    await releaseRefused(label, runIds);
    if (label === 'out_of_credits') await pauseSubmits(label, now);
  }
}

/**
 * The batch failed as a whole. Rows that are not released here are claimed
 * again with the same key when their lease is over.
 */
async function handleSubmitError(err: unknown, runIds: string[], now: Date): Promise<void> {
  logError(`the submit of ${runIds.length} run(s)`, err);
  const kind = err instanceof VendorError ? err.kind : 'other';
  if (kind === 'rate_limited' || kind === 'unavailable' || kind === 'out_of_credits') {
    await attempt('the release of the batch', () => releaseRuns(runIds));
  }
  if (kind === 'out_of_credits' || kind === 'auth') await pauseSubmits(kind, now);
}

async function submitWaiting(vendor: AnswerVendor, now: Date): Promise<void> {
  // A claim takes reservations, so a pause also stops the claims.
  if (submitsPaused(now)) return;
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

function weekKey({ domainId, weekStart }: DomainWeek): string {
  return `${domainId}:${weekStart}`;
}

function addAnsweredWeek(week: DomainWeek): void {
  repairWeeks.delete(weekKey(week));
  answeredWeeks.set(weekKey(week), week);
}

/** `failure` is the error of a run that failed. Both are empty while the task is pending. */
async function pollRun(
  vendor: AnswerVendor,
  { runId, taskId }: PollableRun,
  now: Date,
): Promise<{ recorded?: RecordedRun | null; failure?: string }> {
  const result = await vendor.poll(taskId);
  if (result.state === 'completed') {
    return { recorded: await recordAnswer(runId, taskId, result.answer, now) };
  }
  if (result.state === 'pending') return {};
  const { error, creditsCharged } = result;
  await recordFailure(runId, error, { now, taskId, creditsCharged });
  return { failure: error };
}

/** Errors that say nothing about the one task that was polled: the next polls fail too. */
const VENDOR_WIDE_KINDS: ReadonlySet<string> = new Set([
  'rate_limited',
  'out_of_credits',
  'auth',
  'unavailable',
]);

async function pollSubmitted(vendor: AnswerVendor, now: Date): Promise<void> {
  const runs = await listPollable(now, POLL_LIMIT);
  const failures: string[] = [];
  let unavailable = 0;
  let stopped = false;
  await forEachLimited(runs, POLL_CONCURRENCY, async (run) => {
    if (stopped) return;
    try {
      const { recorded, failure } = await pollRun(vendor, run, now);
      if (failure !== undefined) failures.push(failure);
      if (recorded?.kind !== 'track') return;
      addAnsweredWeek({ domainId: recorded.domainId, weekStart: weekStartOf(recorded.runDate) });
    } catch (err) {
      const vendorWide = err instanceof VendorError && VENDOR_WIDE_KINDS.has(err.kind);
      // The polls that were open at the stop fail in the same way: no more lines.
      if (vendorWide && stopped) return;
      logError(`the poll of run ${run.runId}`, err);
      if (!vendorWide) return;
      // One timeout can be bad luck, so only the fifth one stops the polls.
      if (err.kind === 'unavailable') unavailable += 1;
      stopped = err.kind !== 'unavailable' || unavailable >= MAX_UNAVAILABLE_POLLS;
    }
  });
  logFailures('poll', failures);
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
  for (const week of weeks) {
    if (!answeredWeeks.has(weekKey(week))) repairWeeks.set(weekKey(week), week);
  }
  repairListed = true;
}

/**
 * One at a time: a repair after a restart must not take the connections of the
 * server. What is over the limit waits for the next tick. A week that fails
 * goes to the end of the line, so it cannot block the others.
 */
async function updateTotals(): Promise<void> {
  const batch = [...answeredWeeks.values(), ...repairWeeks.values()].slice(0, MAX_RECOMPUTES);
  for (const week of batch) {
    const key = weekKey(week);
    answeredWeeks.delete(key);
    repairWeeks.delete(key);
    try {
      await recomputeWeek(week.domainId, week.weekStart);
    } catch (err) {
      logError(`the weekly total of domain ${week.domainId}`, err);
      repairWeeks.set(key, week);
    }
  }
}

// --- Tick ---------------------------------------------------------------------

async function runSteps(vendor: AnswerVendor, now: Date): Promise<void> {
  await attempt('the start of waiting profiles', () => activateWaitingProfiles(now));
  await attempt('the plan step', () => planDueRuns(now));
  await attempt('the submit step', () => submitWaiting(vendor, now));
  await attempt('the poll step', () => pollSubmitted(vendor, now));
  await attempt('the expire step', () => expireStale(now));
  await attempt('the list of weeks to repair', () => listRepairWeeks(now));
  await updateTotals();
  // After the paid work: the LLM can take minutes for one draft, and the paid work must not wait.
  await attempt('the snapshot step', () => processSnapshots(now));
  // After the snapshots: Listen is not urgent. Before the gap lists, which wait for its cards.
  await attempt('the listen steps', () => runListenSteps(now));
  // After the snapshots: the weekly lists are not urgent, and each can wait for the LLM.
  await attempt('the gap lists', () => buildDueGapLists(now));
  await attempt('the brief checks', () => checkBriefs(now));
}

/** One line and one mail for each tick that blocks the next ones for too long. */
async function reportStuckTick(now: Date): Promise<void> {
  if (!current || current.reported) return;
  const runningMs = now.getTime() - current.startedAt.getTime();
  if (runningMs <= STUCK_TICK_MS) return;
  current = { ...current, reported: true };
  const minutes = Math.floor(runningMs / 60_000);
  console.error(`[ai-tracking] tick skipped: the previous one runs for ${minutes} minutes`);
  await sendOpsAlert(
    'AI tracking: a tick does not end',
    `One tick of the AI tracking job runs for ${minutes} minutes. No other tick starts until it ends, so tracking stands still.\nLook for [ai-tracking] lines in the server log, then restart the server.`,
  );
}

/**
 * One tick. Does nothing while tracking is off or while the previous tick
 * still runs. The steps are independent: an error in one is logged.
 */
export async function tickAiTracking(
  now: Date = new Date(),
  deps: { vendor?: AnswerVendor } = {},
): Promise<void> {
  if (aiTrackingState() !== 'enabled') return;
  if (current) {
    await reportStuckTick(now);
    return;
  }
  current = { startedAt: now, reported: false };
  try {
    const apiKey = process.env.CLORO_API_KEY?.trim() ?? '';
    await runSteps(deps.vendor ?? createCloroVendor({ apiKey }), now);
  } finally {
    current = null;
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
