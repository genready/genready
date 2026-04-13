import { describe, it, expect } from 'vitest';
import { isUnchangedSince } from '../services/siteAnalysisUnchanged';

const FIXED_NOW = new Date('2026-04-13T12:00:00Z');
const FIVE_DAYS_AGO = new Date('2026-04-08T12:00:00Z');
const FORTY_DAYS_AGO = new Date('2026-03-04T12:00:00Z');

describe('isUnchangedSince', () => {
  it('returns false when there is no previous entry', () => {
    expect(isUnchangedSince({ lastmod: '2026-01-01' }, undefined, FIVE_DAYS_AGO, FIXED_NOW)).toBe(
      false,
    );
  });

  it('returns true when lastmod matches the previous run', () => {
    expect(
      isUnchangedSince(
        { lastmod: '2026-01-01' },
        { url: 'https://example.com/a', pageType: 'informational', lastmod: '2026-01-01' },
        FIVE_DAYS_AGO,
        FIXED_NOW,
      ),
    ).toBe(true);
  });

  it('returns false when lastmod differs', () => {
    expect(
      isUnchangedSince(
        { lastmod: '2026-02-01' },
        { url: 'https://example.com/a', pageType: 'informational', lastmod: '2026-01-01' },
        FIVE_DAYS_AGO,
        FIXED_NOW,
      ),
    ).toBe(false);
  });

  it('falls back to changefreq=yearly within grace window', () => {
    expect(
      isUnchangedSince(
        { changefreq: 'yearly' },
        { url: 'https://example.com/a', pageType: 'informational' },
        FIVE_DAYS_AGO,
        FIXED_NOW,
      ),
    ).toBe(true);
  });

  it('drops changefreq=yearly after the grace window', () => {
    expect(
      isUnchangedSince(
        { changefreq: 'yearly' },
        { url: 'https://example.com/a', pageType: 'informational' },
        FORTY_DAYS_AGO,
        FIXED_NOW,
      ),
    ).toBe(false);
  });

  it('never assumes unchanged for changefreq=daily', () => {
    expect(
      isUnchangedSince(
        { changefreq: 'daily' },
        { url: 'https://example.com/a', pageType: 'informational' },
        FIVE_DAYS_AGO,
        FIXED_NOW,
      ),
    ).toBe(false);
  });

  it('honors changefreq=monthly within 7-day grace only', () => {
    expect(
      isUnchangedSince(
        { changefreq: 'monthly' },
        { url: 'https://example.com/a', pageType: 'informational' },
        FIVE_DAYS_AGO,
        FIXED_NOW,
      ),
    ).toBe(true);
    expect(
      isUnchangedSince(
        { changefreq: 'monthly' },
        { url: 'https://example.com/a', pageType: 'informational' },
        new Date('2026-04-04T12:00:00Z'), // 9 days ago
        FIXED_NOW,
      ),
    ).toBe(false);
  });

  it('uses previous changefreq when current lacks one', () => {
    expect(
      isUnchangedSince(
        {},
        {
          url: 'https://example.com/a',
          pageType: 'informational',
          changefreq: 'never',
        },
        FIVE_DAYS_AGO,
        FIXED_NOW,
      ),
    ).toBe(true);
  });

  it('returns false when there is no previous run completion timestamp', () => {
    expect(
      isUnchangedSince(
        { changefreq: 'yearly' },
        { url: 'https://example.com/a', pageType: 'informational' },
        null,
        FIXED_NOW,
      ),
    ).toBe(false);
  });
});
