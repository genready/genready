import { describe, it, expect, vi } from 'vitest';
import { createSlotPool } from './analysisSlots';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const noQueue = async () => false;

describe('createSlotPool', () => {
  it('lets single scans take every free place, then refuses', () => {
    const pool = createSlotPool({ capacity: 3, siteCapacity: 2, claimQueuedSingle: noQueue });
    expect([pool.tryAcquireSingle(), pool.tryAcquireSingle(), pool.tryAcquireSingle()]).toEqual([
      true,
      true,
      true,
    ]);
    expect(pool.tryAcquireSingle()).toBe(false);
    expect(pool.running).toBe(3);
  });

  // Site pages used to run outside the limit, so a site run and a few single
  // scans together could analyse six or more pages at once.
  it('counts site pages in the same limit', async () => {
    const pool = createSlotPool({ capacity: 3, siteCapacity: 2, claimQueuedSingle: noQueue });
    await pool.acquireSite();
    await pool.acquireSite();
    expect(pool.tryAcquireSingle()).toBe(true);
    expect(pool.tryAcquireSingle()).toBe(false);
  });

  it('keeps one place for single scans, however many site pages wait', async () => {
    const pool = createSlotPool({ capacity: 3, siteCapacity: 2, claimQueuedSingle: noQueue });
    const started: number[] = [];
    for (let i = 0; i < 4; i++) void pool.acquireSite().then(() => started.push(i));
    await tick();
    expect(started).toEqual([0, 1]);
    expect(pool.siteWaiting).toBe(2);
    expect(pool.tryAcquireSingle()).toBe(true);
  });

  it('hands a freed place to a queued single scan before a waiting site page', async () => {
    let queued = 1;
    const claim = vi.fn(async () => {
      if (queued === 0) return false;
      queued--;
      return true;
    });
    const pool = createSlotPool({ capacity: 2, siteCapacity: 2, claimQueuedSingle: claim });
    await pool.acquireSite();
    expect(pool.tryAcquireSingle()).toBe(true);
    let siteStarted = false;
    void pool.acquireSite().then(() => (siteStarted = true));

    pool.release('single'); // the queued single scan takes it
    await tick();
    expect(claim).toHaveBeenCalled();
    expect(siteStarted).toBe(false);
    expect(pool.running).toBe(2);

    pool.release('single'); // nothing queued now: the site page goes
    await tick();
    expect(siteStarted).toBe(true);
    expect(pool.running).toBe(2);
  });

  it('frees the place again when nobody wants it', async () => {
    const pool = createSlotPool({ capacity: 1, siteCapacity: 1, claimQueuedSingle: noQueue });
    expect(pool.tryAcquireSingle()).toBe(true);
    pool.release('single');
    await tick();
    expect(pool.running).toBe(0);
    expect(pool.tryAcquireSingle()).toBe(true);
  });

  it('starts queued single scans left from before a restart', async () => {
    let queued = 2;
    const claim = vi.fn(async () => queued-- > 0);
    const pool = createSlotPool({ capacity: 3, siteCapacity: 2, claimQueuedSingle: claim });
    await pool.drain();
    expect(pool.running).toBe(2);
  });

  it('survives a failed queue lookup and still serves site pages', async () => {
    const pool = createSlotPool({
      capacity: 1,
      siteCapacity: 1,
      claimQueuedSingle: async () => {
        throw new Error('db down');
      },
    });
    expect(pool.tryAcquireSingle()).toBe(true);
    let siteStarted = false;
    void pool.acquireSite().then(() => (siteStarted = true));
    pool.release('single');
    await tick();
    await tick();
    expect(siteStarted).toBe(true);
  });
});
