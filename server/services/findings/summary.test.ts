import { describe, expect, it, vi } from 'vitest';

vi.mock('../../db', () => ({ db: {}, pool: {} }));

import { isVerifiedInPeriod, type SummaryRow } from './summary';

const NOW = new Date('2026-12-22T12:00:00Z');
const DAY = 86_400_000;
const daysAgo = (n: number) => new Date(NOW.getTime() - n * DAY);

const row = (over: Partial<SummaryRow>): SummaryRow => ({
  id: 'f1',
  ruleId: 'content.filler.high',
  status: 'open',
  primaryUrl: null,
  lastVerifiedAt: null,
  regressedAt: null,
  ...over,
});

const inPeriod = (rows: SummaryRow[]) => rows.filter((r) => isVerifiedInPeriod(r, NOW));

describe('isVerifiedInPeriod', () => {
  it('counts a verification inside the last 28 days and none outside', () => {
    const rows = [
      row({ id: 'a', status: 'verified', lastVerifiedAt: daysAgo(1) }),
      row({ id: 'b', status: 'verified', lastVerifiedAt: daysAgo(27) }),
      row({ id: 'c', status: 'verified', lastVerifiedAt: daysAgo(29) }),
      row({ id: 'd', status: 'open', lastVerifiedAt: null }),
    ];
    expect(inPeriod(rows).map((r) => r.id)).toEqual(['a', 'b']);
  });

  it('counts only a finding that is verified now: a regressed or reopened finding with a recent check is not counted', () => {
    const rows = [
      row({ id: 'a', status: 'verified', lastVerifiedAt: daysAgo(2) }),
      row({ id: 'b', status: 'regressed', lastVerifiedAt: daysAgo(3), regressedAt: daysAgo(1) }),
      row({ id: 'c', status: 'open', lastVerifiedAt: daysAgo(4) }),
      row({ id: 'd', status: 'fixed_pending', lastVerifiedAt: daysAgo(5) }),
    ];
    expect(inPeriod(rows).map((r) => r.id)).toEqual(['a']);
  });

  it('is false for a verified finding with no check time', () => {
    expect(isVerifiedInPeriod(row({ status: 'verified' }), NOW)).toBe(false);
  });
});
