/**
 * The findings reconcile each finished scan starts, by job id.
 *
 * `announceCompletion` starts the reconcile fire-and-forget, so a caller that
 * awaits a scan (a scheduled scan, a site analysis page) would otherwise go on
 * before the finding state and any regression email exist. The app runs as one
 * process, so an in-process map is enough. An entry goes when its reconcile
 * settles, waited for or not.
 */
const pending = new Map<string, Promise<void>>();

export function trackReconcile(jobId: string, p: Promise<unknown>): void {
  const settled: Promise<void> = p.then(
    () => undefined,
    () => undefined,
  );
  pending.set(jobId, settled);
  void settled.then(() => {
    // A later scan of the same job id may have replaced this entry.
    if (pending.get(jobId) === settled) pending.delete(jobId);
  });
}

/** Resolves when the job's reconcile settled, at once when there is none. Never rejects. */
export async function awaitReconcile(jobId: string): Promise<void> {
  await pending.get(jobId);
}

/** For tests: how many reconciles have not settled. */
export function pendingReconcileCount(): number {
  return pending.size;
}
