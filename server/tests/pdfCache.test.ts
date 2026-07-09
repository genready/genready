import { describe, it, expect } from 'vitest';
import {
  pdfCacheFilename,
  isExpiredCacheEntry,
  PDF_CACHE_TTL_MS,
  PDF_CACHE_VERSION,
} from '../utils/pdfCache';

const V = `v${PDF_CACHE_VERSION}`;

describe('pdfCacheFilename', () => {
  it('keys by report, user, branding variant, and layout version', () => {
    expect(pdfCacheFilename('job-1', 'user-9', false)).toBe(`job-1.user-9.std.${V}.pdf`);
    expect(pdfCacheFilename('job-1', 'user-9', true)).toBe(`job-1.user-9.wl.${V}.pdf`);
  });

  it('different users never share a cache entry (history/branding are user-scoped)', () => {
    expect(pdfCacheFilename('job-1', 'user-a', false)).not.toBe(
      pdfCacheFilename('job-1', 'user-b', false),
    );
  });

  it('white-label brand tag changes the cache key, so branding edits bust the cache', () => {
    const a = pdfCacheFilename('job-1', 'user-9', true, 'aaaa1111');
    const b = pdfCacheFilename('job-1', 'user-9', true, 'bbbb2222');
    expect(a).toBe(`job-1.user-9.wl-aaaa1111.${V}.pdf`);
    expect(a).not.toBe(b);
  });

  it('brand tag only affects white-label entries, not standard ones', () => {
    expect(pdfCacheFilename('job-1', 'user-9', false, 'aaaa1111')).toBe(
      `job-1.user-9.std.${V}.pdf`,
    );
  });

  it('falls back to anon for missing user ids', () => {
    expect(pdfCacheFilename('job-1', undefined, false)).toBe(`job-1.anon.std.${V}.pdf`);
  });

  it('sanitizes path-unsafe characters', () => {
    expect(pdfCacheFilename('../evil', 'user/../9', false)).not.toMatch(/[/\\]|\.\./);
  });
});

describe('isExpiredCacheEntry', () => {
  const now = new Date('2026-07-07T12:00:00Z').getTime();

  it('keeps entries younger than the TTL', () => {
    expect(isExpiredCacheEntry(now - PDF_CACHE_TTL_MS + 60_000, now)).toBe(false);
  });

  it('expires entries older than the TTL', () => {
    expect(isExpiredCacheEntry(now - PDF_CACHE_TTL_MS - 60_000, now)).toBe(true);
  });
});
