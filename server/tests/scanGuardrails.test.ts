import { describe, it, expect } from 'vitest';
import { decideScanGuardrail, getNextUtcMidnight } from '../services/scanGuardrails';

describe('decideScanGuardrail', () => {
  it('anonymous with 2 scans today (cap 3) → allowed', () => {
    expect(
      decideScanGuardrail({
        isAuthenticated: false,
        anonScansToday: 2,
        userScansToday: 0,
        dailyCap: null,
      }),
    ).toEqual({ allowed: true });
  });
  it('anonymous with 3 scans today (cap 3) → blocked with anon_daily_cap', () => {
    expect(
      decideScanGuardrail({
        isAuthenticated: false,
        anonScansToday: 3,
        userScansToday: 0,
        dailyCap: null,
      }),
    ).toEqual({ allowed: false, reason: 'anon_daily_cap' });
  });
  it('signed-in free under 30 → allowed', () => {
    expect(
      decideScanGuardrail({
        isAuthenticated: true,
        anonScansToday: 0,
        userScansToday: 29,
        dailyCap: 30,
      }),
    ).toEqual({ allowed: true });
  });
  it('signed-in free at 30 → blocked', () => {
    expect(
      decideScanGuardrail({
        isAuthenticated: true,
        anonScansToday: 0,
        userScansToday: 30,
        dailyCap: 30,
      }),
    ).toEqual({ allowed: false, reason: 'user_daily_cap' });
  });
  it('paid (null cap) → always allowed', () => {
    expect(
      decideScanGuardrail({
        isAuthenticated: true,
        anonScansToday: 0,
        userScansToday: 9999,
        dailyCap: null,
      }),
    ).toEqual({ allowed: true });
  });
});

describe('getNextUtcMidnight', () => {
  it('returns the next UTC midnight strictly after a mid-day instant', () => {
    const now = new Date('2026-03-15T13:45:00.000Z');
    const next = getNextUtcMidnight(now);
    expect(next.toISOString()).toBe('2026-03-16T00:00:00.000Z');
  });

  it('rolls to the next day even at exactly midnight', () => {
    const now = new Date('2026-03-15T00:00:00.000Z');
    const next = getNextUtcMidnight(now);
    expect(next.toISOString()).toBe('2026-03-16T00:00:00.000Z');
  });

  it('handles month boundaries', () => {
    const now = new Date('2026-01-31T23:59:59.000Z');
    const next = getNextUtcMidnight(now);
    expect(next.toISOString()).toBe('2026-02-01T00:00:00.000Z');
  });
});
