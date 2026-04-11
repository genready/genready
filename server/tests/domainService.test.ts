import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock db before importing the service (db.ts throws without DATABASE_URL)
vi.mock('../db', () => ({ db: {} }));

import {
  generateVerificationToken,
  verifyMeta,
  verifyFile,
  verifyDns,
  normalizeHostname,
} from '../services/domainService';

describe('generateVerificationToken', () => {
  it('returns a 48-char hex string', () => {
    const t = generateVerificationToken();
    expect(t).toMatch(/^[0-9a-f]{48}$/);
  });
  it('returns unique tokens', () => {
    expect(generateVerificationToken()).not.toBe(generateVerificationToken());
  });
});

describe('normalizeHostname', () => {
  it('strips protocol, www, path, and trailing slash', () => {
    expect(normalizeHostname('https://www.Example.com/path')).toBe('example.com');
    expect(normalizeHostname('Example.COM/')).toBe('example.com');
    expect(normalizeHostname('http://example.com')).toBe('example.com');
  });
  it('preserves subdomains that are not www', () => {
    expect(normalizeHostname('https://docs.example.com')).toBe('docs.example.com');
  });
  it('rejects invalid hostnames', () => {
    expect(() => normalizeHostname('')).toThrow();
    expect(() => normalizeHostname('not a domain')).toThrow();
  });
  it('strips port number', () => {
    expect(normalizeHostname('example.com:8080')).toBe('example.com');
    expect(normalizeHostname('https://example.com:443/foo')).toBe('example.com');
  });
});

describe('verifyMeta', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('returns true when meta tag matches token', async () => {
    const html = '<html><head><meta name="genready-site-verification" content="TOKEN123"></head></html>';
    const fetcher = vi.fn().mockResolvedValue(html);
    expect(await verifyMeta('example.com', 'TOKEN123', fetcher)).toBe(true);
  });
  it('returns false when meta tag missing', async () => {
    const fetcher = vi.fn().mockResolvedValue('<html></html>');
    expect(await verifyMeta('example.com', 'TOKEN123', fetcher)).toBe(false);
  });
  it('returns false when token mismatches', async () => {
    const html = '<meta name="genready-site-verification" content="OTHER">';
    const fetcher = vi.fn().mockResolvedValue(html);
    expect(await verifyMeta('example.com', 'TOKEN123', fetcher)).toBe(false);
  });
  it('returns false on fetcher error', async () => {
    const fetcher = vi.fn().mockRejectedValue(new Error('fail'));
    expect(await verifyMeta('example.com', 'TOKEN123', fetcher)).toBe(false);
  });
  it('returns true when attributes are in reversed order', async () => {
    const html = '<meta content="TOKEN123" name="genready-site-verification">';
    const fetcher = vi.fn().mockResolvedValue(html);
    expect(await verifyMeta('example.com', 'TOKEN123', fetcher)).toBe(true);
  });
});

describe('verifyFile', () => {
  it('returns true when file body matches token', async () => {
    const fetcher = vi.fn().mockResolvedValue('TOKEN123\n');
    expect(await verifyFile('example.com', 'TOKEN123', fetcher)).toBe(true);
  });
  it('returns false on mismatch', async () => {
    const fetcher = vi.fn().mockResolvedValue('OTHER');
    expect(await verifyFile('example.com', 'TOKEN123', fetcher)).toBe(false);
  });
  it('returns false on empty response', async () => {
    const fetcher = vi.fn().mockResolvedValue('');
    expect(await verifyFile('example.com', 'TOKEN123', fetcher)).toBe(false);
  });
  it('returns false on fetcher error', async () => {
    const fetcher = vi.fn().mockRejectedValue(new Error('fail'));
    expect(await verifyFile('example.com', 'TOKEN123', fetcher)).toBe(false);
  });
});

describe('verifyDns', () => {
  it('returns true when TXT record contains the token', async () => {
    const resolver = vi.fn().mockResolvedValue([['genready-verification=TOKEN123']]);
    expect(await verifyDns('example.com', 'TOKEN123', resolver)).toBe(true);
  });
  it('returns false when TXT record missing', async () => {
    const resolver = vi.fn().mockResolvedValue([['v=spf1 ~all']]);
    expect(await verifyDns('example.com', 'TOKEN123', resolver)).toBe(false);
  });
  it('returns false when resolver throws', async () => {
    const resolver = vi.fn().mockRejectedValue(new Error('NXDOMAIN'));
    expect(await verifyDns('example.com', 'TOKEN123', resolver)).toBe(false);
  });
});
