/**
 * Every screenshot is a paid site-shot.com call. This gate makes sure a key
 * pays for at most one capture at a time, and none for a day after a failure.
 * The key is the page URL plus its content hash when known, so the cached
 * clones of one unchanged page share one capture (security audit run-3); a
 * changed page has a new hash and gets a fresh capture. Without a hash the
 * key is the report id.
 *
 * - Callers that ask while a capture for the same report runs get that
 *   capture's promise. The worker and the report page used to start one each.
 * - A capture that returns null is remembered for FAILURE_TTL_MS. The report
 *   page polls up to 6 times on each view, and each poll paid again.
 *
 * State lives in memory, which is correct for the single PM2 process. A
 * restart forgets failures, which costs at most one extra capture per report.
 */
import { setBounded } from '../utils/setBounded';

export type CaptureFn = (url: string, reportId: string) => Promise<string | null>;
export type GatedCaptureFn = (
  url: string,
  reportId: string,
  key?: string,
) => Promise<string | null>;

const FAILURE_TTL_MS = 24 * 60 * 60 * 1000;

export function createScreenshotGate(
  capture: CaptureFn,
  { now = Date.now, maxFailures = 5000 }: { now?: () => number; maxFailures?: number } = {},
): GatedCaptureFn {
  const running = new Map<string, Promise<string | null>>();
  const failedAt = new Map<string, number>();

  return (url, reportId, key = reportId) => {
    const pending = running.get(key);
    if (pending) return pending;

    const failed = failedAt.get(key);
    if (failed !== undefined && now() - failed < FAILURE_TTL_MS) return Promise.resolve(null);
    failedAt.delete(key);

    const job = capture(url, reportId)
      .then((result) => {
        if (result === null) setBounded(failedAt, key, now(), maxFailures);
        return result;
      })
      .finally(() => running.delete(key));
    running.set(key, job);
    return job;
  };
}
