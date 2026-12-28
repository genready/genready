import { z } from 'zod';
import { scanStopSignal } from '../../../utils/scanStop';
import { AI_TIMEOUT_MS } from './base';

/** The waits after HTTP 503, one for each new try. */
const OVERLOAD_WAITS_MS = [2_000, 5_000];
/** The wait after a limit per minute when Google names no time. */
const LIMIT_WAIT_MS = 15_000;
/** Google can name a time close to zero, so the number of tries has an end too. */
const LEAST_LIMIT_WAIT_MS = 1_000;
const MAX_LIMIT_WAITS = 5;
/** Added at random, so that the requests of one scan do not all come back together. */
const RANDOM_MS = 1_000;
/** A new try needs time for its answer, and Google refuses a time limit under 10 seconds. */
const LEAST_TRY_MS = 10_000;

/** The part we read of the JSON text in the message of an `ApiError`. */
const limitAnswer = z.object({
  error: z.object({
    details: z.array(
      z.object({
        /** In `RetryInfo`, for example "34s" or "34.07s". */
        retryDelay: z.string().optional(),
        /** In `QuotaFailure`. */
        violations: z.array(z.object({ quotaId: z.string().optional() })).optional(),
      }),
    ),
  }),
});

/** The time after which a limit per minute is over, or null for every other limit. */
function limitWaitMs(message: string): number | null {
  let json: unknown;
  try {
    json = JSON.parse(message);
  } catch {
    return null;
  }
  const answer = limitAnswer.safeParse(json);
  if (!answer.success) return null;

  const { details } = answer.data.error;
  const quotaIds = details.flatMap((d) => d.violations ?? []).map((v) => v.quotaId ?? '');
  if (quotaIds.some((id) => id.includes('PerDay'))) return null;
  if (!quotaIds.some((id) => id.includes('PerMinute'))) return null;

  const named = details.find((d) => d.retryDelay)?.retryDelay;
  const seconds = /^(\d+(?:\.\d+)?)s$/.exec(named ?? '')?.[1];
  return seconds ? Math.max(Number(seconds) * 1000, LEAST_LIMIT_WAIT_MS) : LIMIT_WAIT_MS;
}

function pause(ms: number, stop?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (stop?.aborted) return resolve();
    const end = () => {
      clearTimeout(timer);
      stop?.removeEventListener('abort', end);
      resolve();
    };
    const timer = setTimeout(end, ms);
    stop?.addEventListener('abort', end);
  });
}

interface TryLimits {
  timeout: number;
  /** Not there for the first try: a scan that stops lets that one end, as for the other providers. */
  abortSignal?: AbortSignal;
}

/**
 * Sends a request to Gemini, and sends it again after a limit per minute or
 * HTTP 503. All tries and waits together stay within `AI_TIMEOUT_MS`. When a
 * wait does not fit, or the scan stops, the last error of Google comes at once.
 */
export async function withRetries<T>(send: (limits: TryLimits) => Promise<T>): Promise<T> {
  const end = Date.now() + AI_TIMEOUT_MS;
  const stop = scanStopSignal();
  let overloads = 0;
  let limits = 0;

  const nextWaitMs = (error: unknown): number | null => {
    const { status, message } = (error ?? {}) as { status?: unknown; message?: unknown };
    if (status === 503) return OVERLOAD_WAITS_MS[overloads++] ?? null;
    if (status !== 429 || limits++ >= MAX_LIMIT_WAITS) return null;
    return limitWaitMs(String(message));
  };

  let tryLimits: TryLimits = { timeout: AI_TIMEOUT_MS };
  let failure: unknown;
  for (;;) {
    try {
      return await send(tryLimits);
    } catch (error) {
      // A new try that was stopped says nothing. The error before it does.
      if (tryLimits.abortSignal?.aborted) throw failure;
      failure = error;
    }
    if (stop?.aborted) throw failure;
    const base = nextWaitMs(failure);
    if (base === null) throw failure;
    const waitMs = base + Math.random() * RANDOM_MS;
    if (Date.now() + waitMs + LEAST_TRY_MS > end) throw failure;

    const { status } = failure as { status: number };
    const seconds = Math.ceil(waitMs / 1000);
    console.warn(`Google Gemini answered with HTTP ${status}. The next try is in ${seconds} s.`);
    await pause(waitMs, stop);
    if (stop?.aborted) throw failure;
    tryLimits = { timeout: end - Date.now(), abortSignal: stop };
  }
}
