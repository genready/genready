import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClock, measureRoundTrip } from './helpers/queryClock';

/** The time limit of agencyReport50.db.test.ts, and the number of its queries. */
const LIMIT_MS = 10_000;
const ROUNDS = 118;
const AT_ONCE = 3;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

interface Job {
  roundTrip: number;
  /** Work of the database for each query. */
  work?: number;
  /** Work of the database for one query more. */
  slowQuery?: number;
  /** Work of our own code. */
  code?: number;
}

/** A job like the report: rounds of 3 queries at once, and code between them. */
async function measure({ roundTrip, work = 5, slowQuery = 0, code = 500 }: Job) {
  const clock = new QueryClock();
  const job = async () => {
    const started = performance.now();
    for (let round = 0; round < ROUNDS; round += 1) {
      await Promise.all(
        Array.from({ length: AT_ONCE }, () => clock.run(() => sleep(roundTrip + work))),
      );
    }
    if (slowQuery) await clock.run(() => sleep(roundTrip + slowQuery));
    await sleep(code);
    const total = performance.now() - started;
    const distance = await measureRoundTrip(() => sleep(roundTrip));
    return { total, own: clock.withoutDistance(total, distance), clock };
  };
  const result = job();
  await vi.runAllTimersAsync();
  return result;
}

describe('the time of a job without the distance to the database', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it.each([2, 75, 250])('is the same with a round trip of %i ms', async (roundTrip) => {
    const { own, clock } = await measure({ roundTrip });
    expect(own).toBeCloseTo(ROUNDS * 5 + 500, 0);
    expect(clock.count).toBe(ROUNDS * AT_ONCE);
    expect(clock.peak).toBe(AT_ONCE);
  });

  it('lets a good report pass that the old limit stopped, far from the database', async () => {
    const { total, own } = await measure({ roundTrip: 85 });
    expect(total).toBeGreaterThan(LIMIT_MS);
    expect(own).toBeLessThan(LIMIT_MS);
  });

  it.each([
    ['every query is slow', { work: 100 }],
    ['one query is slow', { slowQuery: 12_000 }],
    ['our own code is slow', { code: 12_000 }],
  ])('is over the limit when %s, near and far', async (_, slow) => {
    expect((await measure({ roundTrip: 2, ...slow })).own).toBeGreaterThan(LIMIT_MS);
    expect((await measure({ roundTrip: 85, ...slow })).own).toBeGreaterThan(LIMIT_MS);
  });

  it('counts a query that fails, and gives its error back', async () => {
    const clock = new QueryClock();
    await expect(clock.run(() => Promise.reject(new Error('no')))).rejects.toThrow('no');
    expect(clock.count).toBe(1);
  });

  it('is the full time of a job without queries', () => {
    expect(new QueryClock().withoutDistance(700, 85)).toBe(700);
  });
});
