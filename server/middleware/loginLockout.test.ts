import { describe, it, expect, beforeEach } from 'vitest';
import {
  LoginLockout,
  lockoutKey,
  formatLockoutDuration,
  attemptsLeftWarning,
  LOCKOUT_THRESHOLD,
  REPEAT_LOCKOUT_THRESHOLD,
  BASE_LOCKOUT_MS,
  MAX_LOCKOUT_MS,
} from './loginLockout';

const MIN = 60_000;
const HOUR = 60 * MIN;

describe('LoginLockout', () => {
  let now: number;
  let lockout: LoginLockout;
  const key = lockoutKey('203.0.113.7', { userId: 'u1' });

  beforeEach(() => {
    now = Date.UTC(2026, 8, 27, 12, 0, 0);
    lockout = new LoginLockout(() => now);
  });

  function fail(times: number) {
    let result = lockout.recordFailure(key);
    for (let i = 1; i < times; i++) result = lockout.recordFailure(key);
    return result;
  }

  it('allows 9 failures and counts down the attempts left', () => {
    expect(fail(1)).toEqual({ lockedForMs: 0, attemptsLeft: 9, nextLockoutMs: 15 * MIN });
    expect(fail(8)).toEqual({ lockedForMs: 0, attemptsLeft: 1, nextLockoutMs: 15 * MIN });
    expect(lockout.check(key)).toEqual({ locked: false });
  });

  it('locks for 15 minutes on the 10th failure', () => {
    fail(LOCKOUT_THRESHOLD - 1);
    expect(lockout.recordFailure(key)).toEqual({
      lockedForMs: BASE_LOCKOUT_MS,
      attemptsLeft: REPEAT_LOCKOUT_THRESHOLD,
      nextLockoutMs: 30 * MIN,
    });
    expect(BASE_LOCKOUT_MS).toBe(15 * MIN);
    expect(lockout.check(key)).toEqual({ locked: true, retryAfterMs: 15 * MIN });

    now += 10 * MIN;
    expect(lockout.check(key)).toEqual({ locked: true, retryAfterMs: 5 * MIN });

    now += 5 * MIN;
    expect(lockout.check(key)).toEqual({ locked: false });
  });

  it('gives 5 attempts after a lockout expires, then locks for twice as long', () => {
    fail(LOCKOUT_THRESHOLD);
    now += BASE_LOCKOUT_MS;
    expect(REPEAT_LOCKOUT_THRESHOLD).toBe(5);

    expect(fail(1)).toEqual({ lockedForMs: 0, attemptsLeft: 4, nextLockoutMs: 30 * MIN });
    expect(fail(3)).toEqual({ lockedForMs: 0, attemptsLeft: 1, nextLockoutMs: 30 * MIN });
    expect(lockout.check(key)).toEqual({ locked: false });
    expect(lockout.recordFailure(key).lockedForMs).toBe(30 * MIN);
  });

  it('doubles the lockout each round after one expires, capped at 24 hours', () => {
    let lockedFor = fail(LOCKOUT_THRESHOLD).lockedForMs;
    const seen: number[] = [];
    for (let i = 0; i < 9; i++) {
      now += lockedFor; // wait out the current lockout, then fail 5 times
      lockedFor = fail(REPEAT_LOCKOUT_THRESHOLD).lockedForMs;
      seen.push(lockedFor);
    }
    expect(seen).toEqual(
      [30, 60, 120, 240, 480, 960, 1440, 1440, 1440].map((minutes) => minutes * MIN),
    );
    expect(MAX_LOCKOUT_MS).toBe(24 * HOUR);
  });

  it('forgets everything after a successful login', () => {
    fail(LOCKOUT_THRESHOLD);
    now += BASE_LOCKOUT_MS;
    lockout.clear(key);
    expect(fail(1)).toEqual({ lockedForMs: 0, attemptsLeft: 9, nextLockoutMs: 15 * MIN });
  });

  it('clears an account on every IP (password reset)', () => {
    const otherIp = lockoutKey('198.51.100.2', { userId: 'u1' });
    const otherUser = lockoutKey('203.0.113.7', { userId: 'u2' });
    fail(LOCKOUT_THRESHOLD);
    for (let i = 0; i < LOCKOUT_THRESHOLD; i++) {
      lockout.recordFailure(otherIp);
      lockout.recordFailure(otherUser);
    }

    lockout.clearAccount('u1');

    expect(lockout.check(key)).toEqual({ locked: false });
    expect(lockout.check(otherIp)).toEqual({ locked: false });
    expect(lockout.check(otherUser).locked).toBe(true);
  });

  it('forgets escalation 24 hours after the last lockout ends', () => {
    fail(LOCKOUT_THRESHOLD);
    now += BASE_LOCKOUT_MS + 24 * HOUR + 1;
    expect(lockout.recordFailure(key)).toEqual({
      lockedForMs: 0,
      attemptsLeft: 9,
      nextLockoutMs: 15 * MIN,
    });
  });

  it('keys unknown identifiers separately from real accounts', () => {
    expect(lockoutKey('203.0.113.7', { identifier: 'nobody' })).not.toBe(
      lockoutKey('203.0.113.7', { userId: 'nobody' }),
    );
  });
});

describe('formatLockoutDuration', () => {
  it.each([
    [5_000, '1 minute'],
    [61_000, '2 minutes'],
    [15 * MIN, '15 minutes'],
    [60 * MIN, '1 hour'],
    [61 * MIN, '2 hours'],
    [24 * HOUR, '24 hours'],
  ])('formats %d ms as %j', (ms, text) => {
    expect(formatLockoutDuration(ms)).toBe(text);
  });
});

describe('attemptsLeftWarning', () => {
  it.each([
    [4, 15 * MIN, ''],
    [3, 15 * MIN, '3 attempts left before a 15-minute lockout.'],
    [1, 30 * MIN, '1 attempt left before a 30-minute lockout.'],
    [2, 2 * HOUR, '2 attempts left before a 2-hour lockout.'],
    [0, 15 * MIN, ''],
  ])('%d left, next lockout %d ms -> %j', (left, nextMs, text) => {
    expect(attemptsLeftWarning(left, nextMs)).toBe(text);
  });
});
