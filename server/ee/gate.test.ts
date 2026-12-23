import { describe, expect, it } from 'vitest';
import { createGate, createKeyedGate } from './gate';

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

describe('createKeyedGate', () => {
  it('runs one job of a key at a time, and the jobs of another key next to it', async () => {
    const gate = createKeyedGate(1);
    const started: string[] = [];
    const a1 = deferred();
    const a2 = deferred();
    const b1 = deferred();
    const run = (key: string, name: string, job: { promise: Promise<void> }) =>
      gate.run(key, async () => {
        started.push(name);
        await job.promise;
        return name;
      });
    const results = [run('a', 'a1', a1), run('a', 'a2', a2), run('b', 'b1', b1)];
    await Promise.resolve();
    await Promise.resolve();
    expect(started).toEqual(['a1', 'b1']);
    a1.resolve();
    await results[0];
    await Promise.resolve();
    expect(started).toEqual(['a1', 'b1', 'a2']);
    a2.resolve();
    b1.resolve();
    expect(await Promise.all(results)).toEqual(['a1', 'a2', 'b1']);
  });

  it('forgets a key when its last job ends, also after a failure', async () => {
    const gate = createKeyedGate(1);
    await expect(gate.run('a', async () => Promise.reject(new Error('boom')))).rejects.toThrow(
      'boom',
    );
    await gate.run('b', async () => 1);
    expect(gate.size()).toBe(0);
  });
});
