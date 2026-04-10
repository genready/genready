import { describe, it, expect } from 'vitest';
import {
  decideFreeScanQuota,
  getNextUtcMidnight,
} from '../services/scanQuota';

describe('getNextUtcMidnight', () => {
  it('returns next UTC midnight from a mid-day time', () => {
    const now = new Date('2026-04-10T14:23:45.000Z');
    const next = getNextUtcMidnight(now);
    expect(next.toISOString()).toBe('2026-04-11T00:00:00.000Z');
  });

  it('returns next UTC midnight from just before midnight', () => {
    const now = new Date('2026-04-10T23:59:59.000Z');
    const next = getNextUtcMidnight(now);
    expect(next.toISOString()).toBe('2026-04-11T00:00:00.000Z');
  });

  it('returns the following day when called exactly at midnight', () => {
    const now = new Date('2026-04-10T00:00:00.000Z');
    const next = getNextUtcMidnight(now);
    expect(next.toISOString()).toBe('2026-04-11T00:00:00.000Z');
  });
});

describe('decideFreeScanQuota', () => {
  const resetAt = new Date('2026-04-11T00:00:00.000Z');

  it('allows and uses daily bucket when daily is unused', () => {
    const decision = decideFreeScanQuota({
      dailyUsed: 0,
      dailyLimit: 1,
      welcomeBalance: 0,
      resetAt,
    });
    expect(decision).toEqual({ allowed: true, bucket: 'daily' });
  });

  it('allows and uses welcome bucket when daily is exhausted but welcome > 0', () => {
    const decision = decideFreeScanQuota({
      dailyUsed: 1,
      dailyLimit: 1,
      welcomeBalance: 5,
      resetAt,
    });
    expect(decision).toEqual({ allowed: true, bucket: 'welcome' });
  });

  it('blocks when daily is exhausted and welcome is empty', () => {
    const decision = decideFreeScanQuota({
      dailyUsed: 1,
      dailyLimit: 1,
      welcomeBalance: 0,
      resetAt,
    });
    expect(decision).toEqual({
      allowed: false,
      reason: 'daily_exhausted',
      resetAt,
    });
  });

  it('prefers daily bucket over welcome when both available', () => {
    const decision = decideFreeScanQuota({
      dailyUsed: 0,
      dailyLimit: 1,
      welcomeBalance: 5,
      resetAt,
    });
    expect(decision).toEqual({ allowed: true, bucket: 'daily' });
  });

  it('treats welcomeBalance <= 0 as empty', () => {
    const decision = decideFreeScanQuota({
      dailyUsed: 1,
      dailyLimit: 1,
      welcomeBalance: -3,
      resetAt,
    });
    expect(decision.allowed).toBe(false);
  });
});
