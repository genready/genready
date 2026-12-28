import { describe, it, expect, vi } from 'vitest';
import {
  trackReconcile,
  awaitReconcile,
  pendingReconcileCount,
} from '../workers/pendingReconciles';

function deferred() {
  let resolve!: () => void;
  let reject!: (err: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flush = () => new Promise((r) => setImmediate(r));

describe('pendingReconciles', () => {
  it('waits until the tracked reconcile settles', async () => {
    const d = deferred();
    trackReconcile('job-1', d.promise);

    let done = false;
    const waiting = awaitReconcile('job-1').then(() => {
      done = true;
    });
    await flush();
    expect(done).toBe(false);

    d.resolve();
    await waiting;
    expect(done).toBe(true);
    expect(pendingReconcileCount()).toBe(0);
  });

  it('resolves at once for a job with no reconcile', async () => {
    await expect(awaitReconcile('unknown-job', 10)).resolves.toBe(true);
  });

  it('resolves, not rejects, when the reconcile failed', async () => {
    const d = deferred();
    trackReconcile('job-2', d.promise);
    const waiting = awaitReconcile('job-2');

    d.reject(new Error('db down'));

    await expect(waiting).resolves.toBe(true);
    expect(pendingReconcileCount()).toBe(0);
  });

  it('says when the reconcile did not end within the limit', async () => {
    vi.useFakeTimers();
    try {
      const d = deferred();
      trackReconcile('job-5', d.promise);
      const waiting = awaitReconcile('job-5', 10_000);
      await vi.advanceTimersByTimeAsync(10_000);
      await expect(waiting).resolves.toBe(false);

      d.resolve();
      await expect(awaitReconcile('job-5', 10_000)).resolves.toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('forgets a settled reconcile nobody waited for', async () => {
    trackReconcile('job-3', Promise.resolve());
    trackReconcile('job-4', Promise.reject(new Error('boom')));
    await flush();

    expect(pendingReconcileCount()).toBe(0);
  });
});
