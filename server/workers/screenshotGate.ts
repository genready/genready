/**
 * Every screenshot is a paid site-shot.com call. This gate makes sure a report
 * pays for at most one capture at a time, and none for a day after a failure.
 *
 * - Callers that ask while a capture for the same report runs get that
 *   capture's promise. The worker and the report page used to start one each.
 * - A capture that returns null is remembered for FAILURE_TTL_MS. The report
 *   page polls up to 6 times on each view, and each poll paid again.
 *
 * State lives in memory, which is correct for the single PM2 process. A
 * restart forgets failures, which costs at most one extra capture per report.
 */
export type CaptureFn = (url: string, reportId: string) => Promise<string | null>;

const FAILURE_TTL_MS = 24 * 60 * 60 * 1000;

export function createScreenshotGate(
  capture: CaptureFn,
  { now = Date.now, maxFailures = 5000 }: { now?: () => number; maxFailures?: number } = {},
): CaptureFn {
  const running = new Map<string, Promise<string | null>>();
  const failedAt = new Map<string, number>();

  return (url, reportId) => {
    const pending = running.get(reportId);
    if (pending) return pending;

    const failed = failedAt.get(reportId);
    if (failed !== undefined && now() - failed < FAILURE_TTL_MS) return Promise.resolve(null);
    failedAt.delete(reportId);

    const job = capture(url, reportId)
      .then((result) => {
        if (result === null) {
          failedAt.set(reportId, now());
          if (failedAt.size > maxFailures) {
            failedAt.delete(failedAt.keys().next().value as string);
          }
        }
        return result;
      })
      .finally(() => running.delete(reportId));
    running.set(reportId, job);
    return job;
  };
}
