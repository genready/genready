import { describe, expect, it, vi } from 'vitest';
import { createLargePagePlace, isLargePage, LARGE_PAGE_CHARS, LARGE_PAGE_TAGS } from './largePages';

describe('a very large page', () => {
  it('has more than 1 MB of HTML', () => {
    expect(isLargePage('x'.repeat(LARGE_PAGE_CHARS))).toBe(false);
    expect(isLargePage('x'.repeat(LARGE_PAGE_CHARS + 1))).toBe(true);
  });

  it('or very many elements, also with less HTML', () => {
    expect(isLargePage('<br>'.repeat(LARGE_PAGE_TAGS))).toBe(false);
    expect(isLargePage('<br>'.repeat(LARGE_PAGE_TAGS + 1))).toBe(true);
  });

  it('is not a page without text', () => {
    expect(isLargePage('')).toBe(false);
  });
});

describe('the place for very large pages', () => {
  it('has one scan at a time', () => {
    const place = createLargePagePlace();
    expect(place.tryTake('a')).toBe(true);
    expect(place.tryTake('b')).toBe(false);
    expect(place.isTaken).toBe(true);
    place.release('a');
    expect(place.isTaken).toBe(false);
    expect(place.tryTake('b')).toBe(true);
  });

  it('can be taken again by the scan that has it', () => {
    const place = createLargePagePlace();
    place.tryTake('a');
    expect(place.tryTake('a')).toBe(true);
  });

  it('stays taken when a scan without it ends', () => {
    const place = createLargePagePlace();
    place.tryTake('a');
    place.release('b');
    expect(place.tryTake('b')).toBe(false);
  });

  it('knows which scans have to wait for it', () => {
    const place = createLargePagePlace();
    place.tryTake('a');
    place.waitFor('b');
    expect(place.mustWait('b')).toBe(true);
    expect(place.mustWait('normal')).toBe(false);
    place.release('a');
    expect(place.mustWait('b')).toBe(false);
    expect(place.isKnown('b')).toBe(true);
    place.tryTake('b');
    expect(place.isKnown('b')).toBe(false);
  });

  it('tells all that wait when it is free', async () => {
    const place = createLargePagePlace();
    await place.whenFree();
    place.tryTake('a');
    const seen: string[] = [];
    const waits = ['b', 'c'].map((id) => place.whenFree().then(() => seen.push(id)));
    await Promise.resolve();
    expect(seen).toEqual([]);
    place.release('a');
    await Promise.all(waits);
    expect(seen).toEqual(['b', 'c']);
  });

  it('forgets a scan that never came back', () => {
    vi.useFakeTimers();
    try {
      const place = createLargePagePlace();
      place.waitFor('cancelled');
      vi.advanceTimersByTime(2 * 60 * 60_000);
      place.waitFor('b');
      expect(place.isKnown('cancelled')).toBe(false);
      expect(place.isKnown('b')).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
