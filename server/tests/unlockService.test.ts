import { describe, it, expect, vi } from 'vitest';

// Mock db before importing the service (db.ts throws without DATABASE_URL)
vi.mock('../db', () => ({ db: {}, pool: {} }));

import { normalizeDomain, decideUnlockGrant } from '../services/unlockService';

describe('normalizeDomain', () => {
  it('lowercases and strips www', () => {
    expect(normalizeDomain('https://WWW.Example.com/page?x=1')).toBe('example.com');
  });
  it('keeps subdomains other than www', () => {
    expect(normalizeDomain('https://blog.example.com/post')).toBe('blog.example.com');
  });
  it('returns null for garbage', () => {
    expect(normalizeDomain('not a url')).toBeNull();
  });
});

describe('decideUnlockGrant', () => {
  it('already unlocked → unlocked, no new grant', () => {
    expect(decideUnlockGrant({ alreadyUnlocked: true, grantsThisMonth: 3, cap: 3 })).toEqual({
      unlocked: true,
      granted: false,
    });
  });
  it('under cap → grant', () => {
    expect(decideUnlockGrant({ alreadyUnlocked: false, grantsThisMonth: 2, cap: 3 })).toEqual({
      unlocked: true,
      granted: true,
    });
  });
  it('at cap → no unlock', () => {
    expect(decideUnlockGrant({ alreadyUnlocked: false, grantsThisMonth: 3, cap: 3 })).toEqual({
      unlocked: false,
      granted: false,
    });
  });
});
