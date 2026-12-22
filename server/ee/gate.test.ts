import { describe, expect, it } from 'vitest';
import { createGate } from './gate';

function deferred() {
  let resolve!: () => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('createGate', () => {
  it('never runs more than 2 at once, and runs the others in order', async () => {
    const gate = createGate(2);
    let running = 0;
    let peak = 0;
    const started: number[] = [];
    const jobs = Array.from({ length: 5 }, (_, i) => deferred());
    const results = jobs.map((job, i) =>
      gate.run(async () => {
        running += 1;
        peak = Math.max(peak, running);
        started.push(i);
        await job.promise;
        running -= 1;
        return i;
      }),
    );
    await Promise.resolve();
    await Promise.resolve();
    expect(started).toEqual([0, 1]);
    jobs[0].resolve();
    await results[0];
    await Promise.resolve();
    expect(started).toEqual([0, 1, 2]);
    for (const job of jobs) job.resolve();
    expect(await Promise.all(results)).toEqual([0, 1, 2, 3, 4]);
    expect(peak).toBe(2);
    expect(started).toEqual([0, 1, 2, 3, 4]);
  });

  it('frees the slot when a job throws', async () => {
    const gate = createGate(1);
    await expect(
      gate.run(async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(await gate.run(async () => 'next')).toBe('next');
  });

  it('a waiting caller still runs after a failing job ahead of it', async () => {
    const gate = createGate(1);
    const first = deferred();
    const a = gate.run(() => first.promise);
    const b = gate.run(async () => 'b');
    first.reject(new Error('x'));
    await expect(a).rejects.toThrow('x');
    expect(await b).toBe('b');
  });
});
