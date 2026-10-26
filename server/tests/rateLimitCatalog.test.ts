import { describe, it, expect } from 'vitest';
import { describeRateLimitKey } from '../services/rateLimitCatalog';

describe('describeRateLimitKey', () => {
  it('names the WordPress per-site scan counter', () => {
    expect(describeRateLimitKey('wpscan-host:example.com')).toEqual({
      prefix: 'wpscan-host',
      subject: 'example.com',
      label: 'WordPress free scans per site',
      max: 3,
      window: 'day',
    });
  });

  it('keeps colons inside the subject (IPv6 keys)', () => {
    expect(describeRateLimitKey('wpscan-ip:2001:db8:1:2::/64').subject).toBe('2001:db8:1:2::/64');
  });

  it('drops the repeated prefix of merge and live keys', () => {
    expect(describeRateLimitKey('merge:merge:user-1').subject).toBe('user-1');
    expect(describeRateLimitKey('live:live:user-1:dom-2').subject).toBe('user-1:dom-2');
  });

  it('has no maximum for the plan-dependent API limit', () => {
    expect(describeRateLimitKey('v1:key-1')).toMatchObject({ max: null, window: 'minute' });
  });

  it('falls back to the prefix for an unknown prefix', () => {
    expect(describeRateLimitKey('other:abc')).toEqual({
      prefix: 'other',
      subject: 'abc',
      label: 'other',
      max: null,
      window: null,
    });
  });

  it('handles a key without a prefix', () => {
    expect(describeRateLimitKey('plain')).toMatchObject({
      prefix: '',
      subject: 'plain',
      max: null,
    });
  });
});
