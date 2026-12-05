/**
 * Escalating lockout for POST /api/auth/login, per IP + account.
 *
 * - 10 wrong passwords lock that account from that IP for 15 minutes.
 * - After a lockout ends, 5 more wrong passwords lock it again for twice
 *   as long (30m, 1h, 2h, ...), capped at 24 hours.
 * - While locked the password is NOT checked, not even a correct one.
 *   Checking it would still answer every guess, so the lockout would only
 *   change the error text. The escape hatch is "Forgot password?": a
 *   completed reset clears the account on every IP (clearAccount).
 * - A successful login clears that IP + account. History is forgotten 24h
 *   after the last lockout ends (or the last failure, if never locked).
 *
 * Keys use req.ip (the X-Forwarded-For hop Caddy sets, trust proxy = 1),
 * never getClientIp(): that helper reads client-settable headers such as
 * cf-connecting-ip, so a new fake value per request would dodge the lockout.
 * authLimiter (server/middleware/authLimiter.ts) still caps each IP across all accounts.
 *
 * In-memory: production is a single PM2 fork process. A restart clears
 * everything, which only ever hands out a few extra attempts.
 */

import { ipKeyGenerator } from 'express-rate-limit';

export const LOCKOUT_THRESHOLD = 10;
/** Wrong passwords allowed after a lockout expires, before the next one. */
export const REPEAT_LOCKOUT_THRESHOLD = 5;
export const BASE_LOCKOUT_MS = 15 * 60 * 1000;
export const MAX_LOCKOUT_MS = 24 * 60 * 60 * 1000;
const MEMORY_MS = 24 * 60 * 60 * 1000;
const SWEEP_AT_SIZE = 10_000;

interface LockoutState {
  accountId: string | null;
  failures: number;
  level: number;
  lockedUntil: number;
  lastFailureAt: number;
}

export type LockoutCheck = { locked: false } | { locked: true; retryAfterMs: number };

export interface FailureResult {
  /** 0 when this failure did not start a lockout. */
  lockedForMs: number;
  /** Wrong passwords left before the next lockout. */
  attemptsLeft: number;
  /** How long that next lockout will last. */
  nextLockoutMs: number;
}

/** A found account is keyed by id, so its username and email share one lock. */
export function lockoutKey(ip: string, who: { userId: string } | { identifier: string }): string {
  // One host gets a whole IPv6 /64, so its addresses share one key (audit run-3).
  const net = ipKeyGenerator(ip, 64);
  return 'userId' in who ? `${net}|user:${who.userId}` : `${net}|name:${who.identifier}`;
}

function accountIdOf(key: string): string | null {
  const marker = key.indexOf('|user:');
  return marker === -1 ? null : key.slice(marker + '|user:'.length);
}

function lockoutDurationMs(level: number): number {
  return Math.min(BASE_LOCKOUT_MS * 2 ** (level - 1), MAX_LOCKOUT_MS);
}

export class LoginLockout {
  private readonly states = new Map<string, LockoutState>();

  constructor(private readonly now: () => number = () => Date.now()) {}

  check(key: string): LockoutCheck {
    const state = this.current(key);
    const remaining = state ? state.lockedUntil - this.now() : 0;
    return remaining > 0 ? { locked: true, retryAfterMs: remaining } : { locked: false };
  }

  recordFailure(key: string): FailureResult {
    const now = this.now();
    const state = this.current(key) ?? {
      accountId: accountIdOf(key),
      failures: 0,
      level: 0,
      lockedUntil: 0,
      lastFailureAt: now,
    };
    const failures = state.failures + 1;
    // Once locked before, fewer failures are allowed before the next lock.
    const threshold = state.level > 0 ? REPEAT_LOCKOUT_THRESHOLD : LOCKOUT_THRESHOLD;
    const shouldLock = failures >= threshold;
    const level = shouldLock ? state.level + 1 : state.level;
    const lockedForMs = shouldLock ? lockoutDurationMs(level) : 0;

    this.states.set(key, {
      ...state,
      failures: shouldLock ? 0 : failures,
      level,
      lockedUntil: shouldLock ? now + lockedForMs : state.lockedUntil,
      lastFailureAt: now,
    });
    this.sweepIfLarge();

    const attemptsLeft = shouldLock ? REPEAT_LOCKOUT_THRESHOLD : threshold - failures;
    return { lockedForMs, attemptsLeft, nextLockoutMs: lockoutDurationMs(level + 1) };
  }

  clear(key: string): void {
    this.states.delete(key);
  }

  clearAccount(accountId: string): void {
    for (const [key, state] of this.states) {
      if (state.accountId === accountId) this.states.delete(key);
    }
  }

  private current(key: string): LockoutState | undefined {
    const state = this.states.get(key);
    if (state && this.isStale(state)) {
      this.states.delete(key);
      return undefined;
    }
    return state;
  }

  private isStale(state: LockoutState): boolean {
    return this.now() > Math.max(state.lockedUntil, state.lastFailureAt) + MEMORY_MS;
  }

  private sweepIfLarge(): void {
    if (this.states.size < SWEEP_AT_SIZE) return;
    for (const [key, state] of this.states) {
      if (this.isStale(state)) this.states.delete(key);
    }
  }
}

export function formatLockoutDuration(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  const hours = Math.ceil(minutes / 60);
  return `${hours} hour${hours === 1 ? '' : 's'}`;
}

/** "3 attempts left before a 30-minute lockout." when 1-3 are left, else "". */
export function attemptsLeftWarning(attemptsLeft: number, nextLockoutMs: number): string {
  if (attemptsLeft < 1 || attemptsLeft > 3) return '';
  const minutes = Math.ceil(nextLockoutMs / 60_000);
  const length = minutes < 60 ? `${minutes}-minute` : `${Math.ceil(minutes / 60)}-hour`;
  return `${attemptsLeft} attempt${attemptsLeft === 1 ? '' : 's'} left before a ${length} lockout.`;
}

export function lockedOutMessage(retryAfterMs: number): string {
  return `Too many failed login attempts. Try again in ${formatLockoutDuration(retryAfterMs)}, or use "Forgot password?" to get back in now.`;
}
