import { describe, it, expect } from 'vitest';
import { loginLockoutMessage } from './loginRateLimit';

describe('loginLockoutMessage', () => {
  const now = Date.UTC(2026, 8, 27, 12, 0, 0);

  it('rounds the remaining time up to whole minutes', () => {
    expect(loginLockoutMessage(new Date(now + 61_000), now)).toBe(
      'Too many failed login attempts. Try again in 2 minutes.',
    );
  });

  it('says "1 minute" when less than a minute is left', () => {
    expect(loginLockoutMessage(new Date(now + 5_000), now)).toBe(
      'Too many failed login attempts. Try again in 1 minute.',
    );
  });

  it('falls back to the full window when the reset time is unknown', () => {
    expect(loginLockoutMessage(undefined, now)).toBe(
      'Too many failed login attempts. Try again in 15 minutes.',
    );
  });
});
