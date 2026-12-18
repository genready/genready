import { describe, expect, it, vi } from 'vitest';

vi.mock('../../db', () => ({ pool: {}, db: {} }));

import { decideStart, startLimitOf } from './activations';

/** The rules of the start limit. The SQL is proven in server/tests/aiTrackingActivations.db.test.ts. */
describe('startLimitOf', () => {
  it('is the sites of the plan + 2', () => {
    expect(startLimitOf({ plan: 'pro', role: 'user' })).toBe(5);
    expect(startLimitOf({ plan: 'agency', role: 'user' })).toBe(22);
    expect(startLimitOf({ plan: 'agency50', role: 'user' })).toBe(52);
  });

  it('has no limit for the internal plan and for an admin', () => {
    expect(startLimitOf({ plan: 'internal', role: 'user' })).toBeNull();
    expect(startLimitOf({ plan: 'pro', role: 'admin' })).toBeNull();
  });
});

describe('decideStart', () => {
  const days = (n: number) =>
    Array.from({ length: n }, (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}`);

  it('allows a start under the limit, with the runs of the first day', () => {
    expect(decideStart(5, { startDays: days(4), sameHost: false })).toEqual({
      allowed: true,
      firstDay: true,
    });
  });

  it('at the limit, the next start is 30 days after the oldest start', () => {
    expect(decideStart(5, { startDays: days(5), sameHost: false })).toEqual({
      allowed: false,
      nextStart: '2026-12-31',
    });
  });

  it('over the limit (after a smaller plan), it waits until enough starts are old', () => {
    // 7 starts and a limit of 5: the 3rd oldest (12-03) must leave the window.
    expect(decideStart(5, { startDays: days(7), sameHost: false })).toEqual({
      allowed: false,
      nextStart: '2027-01-02',
    });
  });

  it('the same site again in 30 days starts without the runs of the first day', () => {
    expect(decideStart(5, { startDays: days(1), sameHost: true })).toEqual({
      allowed: true,
      firstDay: false,
    });
    expect(decideStart(null, { startDays: days(1), sameHost: true })).toEqual({
      allowed: true,
      firstDay: false,
    });
  });

  it('no limit allows every start', () => {
    expect(decideStart(null, { startDays: days(30), sameHost: false })).toEqual({
      allowed: true,
      firstDay: true,
    });
  });
});
