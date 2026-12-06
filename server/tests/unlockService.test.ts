import { describe, it, expect } from 'vitest';

import { normalizeDomain } from '../services/unlockService';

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
