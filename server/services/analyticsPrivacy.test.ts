import { describe, it, expect, vi } from 'vitest';
import { createVisitorHasher, truncateIp } from './analyticsPrivacy';

describe('truncateIp', () => {
  it('zeroes the last IPv4 octet', () => {
    expect(truncateIp('203.0.113.77')).toBe('203.0.113.0');
  });

  it('unwraps IPv4-mapped IPv6 before truncating', () => {
    expect(truncateIp('::ffff:198.51.100.9')).toBe('198.51.100.0');
  });

  it('keeps only the first 48 bits of an IPv6 address', () => {
    expect(truncateIp('2001:db8:85a3:8d3:1319:8a2e:370:7348')).toBe('2001:db8:85a3::');
    expect(truncateIp('2001:db8::1')).toBe('2001:db8:0::');
    expect(truncateIp('::1')).toBe('0:0:0::');
  });

  it('returns null for empty or invalid input rather than storing it', () => {
    expect(truncateIp(undefined)).toBeNull();
    expect(truncateIp('')).toBeNull();
    expect(truncateIp('not-an-ip')).toBeNull();
    expect(truncateIp('999.1.1.1')).toBeNull();
  });
});

describe('createVisitorHasher', () => {
  const at = (iso: string) => () => new Date(iso);

  it('gives the same visitor the same code within a day', () => {
    let now = new Date('2026-09-29T08:00:00Z');
    const hash = createVisitorHasher(() => now);
    const morning = hash('203.0.113.7', 'Firefox');
    now = new Date('2026-09-29T23:59:00Z');
    expect(hash('203.0.113.7', 'Firefox')).toBe(morning);
  });

  it('cannot link the same visitor across days', () => {
    let now = new Date('2026-09-29T23:59:00Z');
    const hash = createVisitorHasher(() => now);
    const today = hash('203.0.113.7', 'Firefox');
    now = new Date('2026-09-30T00:01:00Z');
    expect(hash('203.0.113.7', 'Firefox')).not.toBe(today);
  });

  it('separates visitors by IP and by browser', () => {
    const hash = createVisitorHasher(at('2026-09-29T12:00:00Z'));
    const a = hash('203.0.113.7', 'Firefox');
    expect(hash('203.0.113.8', 'Firefox')).not.toBe(a);
    expect(hash('203.0.113.7', 'Safari')).not.toBe(a);
  });

  it('makes one salt per day, never storing the raw IP in the output', () => {
    const makeSalt = vi.fn(() => 'fixed-salt');
    const hash = createVisitorHasher(at('2026-09-29T12:00:00Z'), makeSalt);
    const code = hash('203.0.113.7', 'Firefox');
    hash('198.51.100.1', 'Safari');
    expect(makeSalt).toHaveBeenCalledTimes(1);
    expect(code).toMatch(/^[0-9a-f]{32}$/);
    expect(code).not.toContain('203');
  });

  it('returns null without an IP', () => {
    expect(createVisitorHasher()(undefined, 'Firefox')).toBeNull();
  });
});
