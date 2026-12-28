import { describe, expect, it, vi } from 'vitest';
import {
  createLargePagePlace,
  isLargeMarkup,
  isLargePage,
  LARGE_PAGE_CHARS,
  LARGE_PAGE_SIZE,
} from './largePages';

describe('a very large page', () => {
  it('has more than 1 MB of HTML', () => {
    expect(isLargePage('x'.repeat(LARGE_PAGE_CHARS * 0.9))).toBe(false);
    expect(isLargePage('x'.repeat(LARGE_PAGE_CHARS + 1))).toBe(true);
  });

  it('or very many elements, also with less HTML', () => {
    expect(isLargePage('<br>'.repeat(LARGE_PAGE_SIZE / 5 - 10))).toBe(false);
    expect(isLargePage('<br>'.repeat(LARGE_PAGE_SIZE / 5 + 1))).toBe(true);
    expect(isLargePage('<p a b>c'.repeat(LARGE_PAGE_SIZE / 8 + 1))).toBe(true);
  });

  it('or very long attributes in the parsed page', () => {
    const broken = (paragraphs: number) =>
      `<p><b title="${'x'.repeat(1_000)}"></p>${'<p>x</p>'.repeat(paragraphs)}`;
    const copies = LARGE_PAGE_SIZE / 113;
    expect(isLargePage(broken(copies * 0.9))).toBe(false);
    expect(isLargePage(broken(copies * 1.1))).toBe(true);
  });

  it('is not a page without text', () => {
    expect(isLargePage('')).toBe(false);
  });
});

describe('the HTML of a step', () => {
  it('is large for its text or for its tags', () => {
    expect(isLargeMarkup('')).toBe(false);
    expect(isLargeMarkup('x'.repeat(LARGE_PAGE_CHARS))).toBe(false);
    expect(isLargeMarkup('x'.repeat(LARGE_PAGE_CHARS + 10))).toBe(true);
    expect(isLargeMarkup('<br>'.repeat(LARGE_PAGE_SIZE / 4))).toBe(false);
    expect(isLargeMarkup('<br>'.repeat(LARGE_PAGE_SIZE / 3))).toBe(true);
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
    expect(await place.whenFree(1_000)).toBe(true);
    place.tryTake('a');
    const seen: string[] = [];
    const waits = ['b', 'c'].map((id) => place.whenFree(1_000).then(() => seen.push(id)));
    await Promise.resolve();
    expect(seen).toEqual([]);
    place.release('a');
    await Promise.all(waits);
    expect(seen).toEqual(['b', 'c']);
  });

  it('tells a scan that waited too long', async () => {
    const place = createLargePagePlace();
    place.tryTake('a');
    expect(await place.whenFree(5)).toBe(false);
    place.release('a');
    expect(place.isTaken).toBe(false);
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
