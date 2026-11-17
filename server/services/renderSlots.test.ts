import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRenderSlots } from './renderSlots';

describe('createRenderSlots', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('gives a slot at once while one is free', async () => {
    const slots = createRenderSlots({ max: 2, acquireTimeoutMs: 1000 });
    await slots.acquire();
    await slots.acquire();
    expect(slots.inflight).toBe(2);
  });

  it('hands a released slot to the next waiter', async () => {
    const slots = createRenderSlots({ max: 1, acquireTimeoutMs: 1000 });
    const release = await slots.acquire();
    const waiting = slots.acquire();
    release();
    await expect(waiting).resolves.toBeTypeOf('function');
    expect(slots.inflight).toBe(1);
  });

  it('a waiter that timed out does not take a slot later', async () => {
    vi.useFakeTimers();
    const slots = createRenderSlots({ max: 2, acquireTimeoutMs: 15_000 });
    const releaseA = await slots.acquire();
    const releaseB = await slots.acquire();

    const lateResult = slots.acquire().catch((err: Error) => err.message);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await lateResult).toMatch(/acquirePage exceeded 15000ms/);

    releaseA();
    releaseB();
    expect(slots.inflight).toBe(0);

    // Both slots are free for new renders.
    await slots.acquire();
    await slots.acquire();
    expect(slots.inflight).toBe(2);
  });

  it('a second call of one release function frees nothing more', async () => {
    const slots = createRenderSlots({ max: 2, acquireTimeoutMs: 1000 });
    const release = await slots.acquire();
    await slots.acquire();
    release();
    release();
    expect(slots.inflight).toBe(1);
  });

  it('never runs more renders than the limit', async () => {
    const slots = createRenderSlots({ max: 2, acquireTimeoutMs: 1000 });
    const releases = await Promise.all([slots.acquire(), slots.acquire()]);
    const queued = [slots.acquire(), slots.acquire(), slots.acquire()];
    queued.forEach((p) => p.catch(() => {}));
    expect(slots.inflight).toBe(2);
    releases[0]();
    await queued[0];
    expect(slots.inflight).toBe(2);
    expect(slots.waiting).toBe(2);
  });
});
