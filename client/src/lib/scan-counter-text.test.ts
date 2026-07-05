import { describe, it, expect } from 'vitest';
import { getScanCounterState } from './scan-counter-text';
import type { UsageData } from '@/hooks/use-usage';

function makeUsage(overrides: Partial<UsageData> = {}): UsageData {
  return {
    used: 0,
    limit: null,
    remaining: null,
    isUnlimited: false,
    subscribed: false,
    plan: 'free',
    periodStart: '2026-07-01',
    periodEnd: '2026-07-31',
    bonusCredits: 0,
    dailyReports: null,
    welcomeCreditsRemaining: null,
    nextResetAt: null,
    scansToday: 0,
    dailyCap: 30,
    resetAt: '2026-07-06T00:00:00.000Z',
    fullReportGrants: { usedThisMonth: 0, cap: 3 },
    ...overrides,
  };
}

describe('getScanCounterState', () => {
  it('returns an empty, non-warning state when there is no daily cap (unlimited plans)', () => {
    const state = getScanCounterState(makeUsage({ dailyCap: null, isUnlimited: true }));
    expect(state.label).toBe('');
    expect(state.warning).toBe(false);
    expect(state.kind).toBe('available');
  });

  it('shows remaining scans left today when under the cap', () => {
    const state = getScanCounterState(makeUsage({ dailyCap: 30, scansToday: 12 }));
    expect(state.label).toBe('18 scans left today');
    expect(state.warning).toBe(false);
    expect(state.kind).toBe('available');
  });

  it('uses singular phrasing for exactly 1 remaining', () => {
    const state = getScanCounterState(makeUsage({ dailyCap: 30, scansToday: 29 }));
    expect(state.label).toBe('1 scan left today');
  });

  it('flags a warning state once the daily cap is exhausted', () => {
    const state = getScanCounterState(makeUsage({ dailyCap: 30, scansToday: 30 }));
    expect(state.label).toBe('0 scans left today');
    expect(state.warning).toBe(true);
    expect(state.kind).toBe('used-up');
  });

  it('clamps to 0 rather than going negative if scansToday overshoots the cap', () => {
    const state = getScanCounterState(makeUsage({ dailyCap: 30, scansToday: 45 }));
    expect(state.label).toBe('0 scans left today');
    expect(state.warning).toBe(true);
  });
});
