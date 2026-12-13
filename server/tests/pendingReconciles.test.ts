import { describe, it, expect } from 'vitest';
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
    await expect(awaitReconcile('unknown-job')).resolves.toBeUndefined();
  });

  it('resolves, not rejects, when the reconcile failed', async () => {
    const d = deferred();
    trackReconcile('job-2', d.promise);
    const waiting = awaitReconcile('job-2');

    d.reject(new Error('db down'));

    await expect(waiting).resolves.toBeUndefined();
    expect(pendingReconcileCount()).toBe(0);
  });

  it('forgets a settled reconcile nobody waited for', async () => {
    trackReconcile('job-3', Promise.resolve());
    trackReconcile('job-4', Promise.reject(new Error('boom')));
    await flush();

    expect(pendingReconcileCount()).toBe(0);
  });
});
