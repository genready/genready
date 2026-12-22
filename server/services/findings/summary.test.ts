import { describe, expect, it, vi } from 'vitest';

vi.mock('../../db', () => ({ db: {}, pool: {} }));

import { summarizeFindings, type SummaryRow } from './summary';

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

describe('summarizeFindings', () => {
  it('counts open and fixed_pending as open, and ignores verified, regressed and ignored', () => {
    const summary = summarizeFindings(
      [
        row({ id: 'a', status: 'open' }),
        row({ id: 'b', status: 'fixed_pending' }),
        row({ id: 'c', status: 'verified' }),
        row({ id: 'd', status: 'regressed' }),
        row({ id: 'e', status: 'ignored' }),
      ],
      NOW,
    );
    expect(summary.open).toBe(2);
  });

  it('counts a verification inside the last 28 days and none outside', () => {
    const summary = summarizeFindings(
      [
        row({ id: 'a', status: 'verified', lastVerifiedAt: daysAgo(1) }),
        row({ id: 'b', status: 'verified', lastVerifiedAt: daysAgo(27) }),
        row({ id: 'c', status: 'verified', lastVerifiedAt: daysAgo(29) }),
        row({ id: 'd', status: 'open', lastVerifiedAt: null }),
      ],
      NOW,
    );
    expect(summary.verifiedInPeriod).toBe(2);
  });

  it('counts only a finding that is verified now: a regressed or reopened finding with a recent check is not counted', () => {
    const summary = summarizeFindings(
      [
        row({ id: 'a', status: 'verified', lastVerifiedAt: daysAgo(2) }),
        row({ id: 'b', status: 'regressed', lastVerifiedAt: daysAgo(3), regressedAt: daysAgo(1) }),
        row({ id: 'c', status: 'open', lastVerifiedAt: daysAgo(4) }),
        row({ id: 'd', status: 'fixed_pending', lastVerifiedAt: daysAgo(5) }),
      ],
      NOW,
    );
    expect(summary.verifiedInPeriod).toBe(1);
  });

  it('lists regressions newest first, at most 20, with the rule metric as label', () => {
    const rows = Array.from({ length: 25 }, (_, i) =>
      row({
        id: `r${i}`,
        status: 'regressed',
        regressedAt: daysAgo(i),
        primaryUrl: `https://example.com/${i}`,
      }),
    );
    const summary = summarizeFindings([row({ status: 'open' }), ...rows], NOW);
    expect(summary.regressions).toHaveLength(20);
    expect(summary.regressions[0]).toEqual({
      findingId: 'r0',
      ruleId: 'content.filler.high',
      label: 'Filler Words',
      primaryUrl: 'https://example.com/0',
      regressedAt: daysAgo(0).toISOString(),
    });
    expect(summary.regressions[19].findingId).toBe('r19');
  });

  it('uses the rule id as label for an unknown rule, and null for a missing URL', () => {
    const summary = summarizeFindings(
      [row({ status: 'regressed', ruleId: 'gone.rule', regressedAt: daysAgo(1) })],
      NOW,
    );
    expect(summary.regressions[0]).toMatchObject({ label: 'gone.rule', primaryUrl: null });
  });

  it('is empty for no findings', () => {
    expect(summarizeFindings([], NOW)).toEqual({ open: 0, verifiedInPeriod: 0, regressions: [] });
  });
});
