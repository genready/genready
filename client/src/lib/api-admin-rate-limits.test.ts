import { describe, it, expect } from 'vitest';
import {
  formatRateLimitUsage,
  formatRateLimitConfirmation,
  describeRateLimitResetFailure,
  type AdminRateLimit,
} from './api-admin-rate-limits';
import { ApiError } from '@/lib/queryClient';

const limit: AdminRateLimit = {
  key: 'wpscan-host:example.com',
  prefix: 'wpscan-host',
  subject: 'example.com',
  label: 'WordPress free scans per site',
  hits: 3,
  max: 3,
  window: 'day',
  usedUp: true,
  resetAt: '2026-10-26T12:00:00.000Z',
};

describe('formatRateLimitUsage', () => {
  it('shows hits, maximum and window', () => {
    expect(formatRateLimitUsage(limit)).toBe('3 of 3 a day');
  });

  it('shows only the hits when the maximum depends on the plan', () => {
    expect(formatRateLimitUsage({ ...limit, hits: 12, max: null, window: 'minute' })).toBe(
      '12 a minute',
    );
  });

  it('shows only the hits for an unknown counter', () => {
    expect(formatRateLimitUsage({ ...limit, max: null, window: null })).toBe('3');
  });
});

describe('formatRateLimitConfirmation', () => {
  it('names the counter and the subject', () => {
    const copy = formatRateLimitConfirmation(limit);
    expect(copy).toContain('WordPress free scans per site');
    expect(copy).toContain('example.com');
  });

  it('never contains an em dash (repo convention: hyphens only)', () => {
    // Built from the char code: the pre-commit hook rewrites em dashes, and a
    // backslash-u escape too, which would turn this into not.toContain('-').
    expect(formatRateLimitConfirmation(limit)).not.toContain(String.fromCharCode(0x2014));
  });
});

describe('describeRateLimitResetFailure', () => {
  it('treats a 404 not_found as already reset', () => {
    const error = new ApiError(404, { reason: 'not_found' }, 'gone');
    expect(describeRateLimitResetFailure(error).alreadyGone).toBe(true);
  });

  it('passes the server message through for other failures', () => {
    const error = new ApiError(400, { reason: 'protected' }, 'It cannot be reset.');
    expect(describeRateLimitResetFailure(error)).toEqual({
      alreadyGone: false,
      message: 'It cannot be reset.',
    });
  });
});
