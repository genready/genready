import { describe, it, expect } from 'vitest';
import { hasNofollowMetaRobots, hasNofollowRel } from '../services/spiderCrawler';

describe('hasNofollowRel', () => {
  it('returns false for undefined or empty', () => {
    expect(hasNofollowRel(undefined)).toBe(false);
    expect(hasNofollowRel('')).toBe(false);
  });

  it('returns true when rel contains nofollow as a standalone token', () => {
    expect(hasNofollowRel('nofollow')).toBe(true);
    expect(hasNofollowRel('noopener nofollow')).toBe(true);
    expect(hasNofollowRel('  nofollow  noreferrer')).toBe(true);
  });

  it('is case-insensitive', () => {
    expect(hasNofollowRel('NoFollow')).toBe(true);
    expect(hasNofollowRel('NOFOLLOW')).toBe(true);
  });

  it('does not match partial matches like "nofollowed"', () => {
    expect(hasNofollowRel('nofollowed')).toBe(false);
  });

  it('returns false for unrelated rel values', () => {
    expect(hasNofollowRel('noopener noreferrer')).toBe(false);
    expect(hasNofollowRel('canonical')).toBe(false);
  });
});

describe('hasNofollowMetaRobots', () => {
  it('detects nofollow in meta robots', () => {
    const html = '<html><head><meta name="robots" content="nofollow"></head></html>';
    expect(hasNofollowMetaRobots(html)).toBe(true);
  });

  it('detects compound values like index,nofollow', () => {
    const html = '<html><head><meta name="robots" content="index, nofollow"></head></html>';
    expect(hasNofollowMetaRobots(html)).toBe(true);
  });

  it('detects "none" which implies nofollow', () => {
    const html = '<html><head><meta name="robots" content="none"></head></html>';
    expect(hasNofollowMetaRobots(html)).toBe(true);
  });

  it('is case-insensitive on tag name and content', () => {
    const html = '<HTML><HEAD><META NAME="ROBOTS" CONTENT="NOFOLLOW"></HEAD></HTML>';
    expect(hasNofollowMetaRobots(html)).toBe(true);
  });

  it('returns false when meta robots permits follow', () => {
    const html = '<html><head><meta name="robots" content="index, follow"></head></html>';
    expect(hasNofollowMetaRobots(html)).toBe(false);
  });

  it('returns false when no meta robots tag is present', () => {
    const html = '<html><head><title>hi</title></head><body>hi</body></html>';
    expect(hasNofollowMetaRobots(html)).toBe(false);
  });

  it('ignores meta tags with a different name attribute', () => {
    const html = '<html><head><meta name="description" content="nofollow"></head></html>';
    expect(hasNofollowMetaRobots(html)).toBe(false);
  });
});
