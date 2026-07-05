import { describe, it, expect } from 'vitest';
import { classifyScanError } from './scan-error';
import { ApiError } from '@/lib/queryClient';

describe('classifyScanError', () => {
  it('routes anon_daily_cap guardrail hits to the signup prompt', () => {
    const err = new ApiError(
      429,
      { code: 'SCAN_GUARDRAIL_REACHED', reason: 'anon_daily_cap', plan: 'anonymous' },
      'Daily scan limit reached for anonymous scans. Create a free account to keep scanning.',
    );
    expect(classifyScanError(err)).toEqual({ kind: 'signup' });
  });

  it('routes user_daily_cap guardrail hits to the upgrade prompt with resetAt and plan', () => {
    const err = new ApiError(
      429,
      {
        code: 'SCAN_GUARDRAIL_REACHED',
        reason: 'user_daily_cap',
        resetAt: '2026-07-06T00:00:00.000Z',
        plan: 'free',
      },
      "You've hit today's fair-use scan limit. It resets at midnight UTC.",
    );
    expect(classifyScanError(err)).toEqual({
      kind: 'upgrade',
      resetAt: '2026-07-06T00:00:00.000Z',
      plan: 'free',
    });
  });

  it('degrades unknown guardrail reasons to the upgrade prompt (never a raw error)', () => {
    const err = new ApiError(
      429,
      { code: 'SCAN_GUARDRAIL_REACHED', reason: 'some_future_cap' },
      'Limit reached.',
    );
    expect(classifyScanError(err)).toEqual({ kind: 'upgrade', resetAt: null, plan: undefined });
  });

  it('falls back to the signup prompt on legacy message substrings', () => {
    expect(classifyScanError(new Error('You have used your free scan for today'))).toEqual({
      kind: 'signup',
    });
    expect(classifyScanError(new Error('Sign up to continue scanning'))).toEqual({
      kind: 'signup',
    });
  });

  it('returns a generic error action for anything else', () => {
    expect(classifyScanError(new Error('Network hiccup'))).toEqual({
      kind: 'error',
      message: 'Network hiccup',
    });
  });

  it('supplies a default message for non-Error throws', () => {
    expect(classifyScanError(undefined)).toEqual({
      kind: 'error',
      message: 'Failed to start analysis. Please try again.',
    });
  });
});
