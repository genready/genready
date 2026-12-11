import { describe, it, expect, vi, afterEach } from 'vitest';
import { ttlCache } from './cache';

afterEach(() => vi.useRealTimers());

describe('ttlCache', () => {
  it('returns a stored value and undefined for an unknown key', () => {
    const c = ttlCache<number>(3, 1000);
    c.set('a', 1);
    expect(c.get('a')).toBe(1);
    expect(c.get('b')).toBeUndefined();
  });

  it('expires an entry after the ttl', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-10T00:00:00Z'));
    const c = ttlCache<number>(3, 1000);
    c.set('a', 1);
    vi.advanceTimersByTime(999);
    expect(c.get('a')).toBe(1);
    vi.advanceTimersByTime(2);
    expect(c.get('a')).toBeUndefined();
  });

  it('evicts the oldest entry when full', () => {
    const c = ttlCache<number>(2, 1000);
    c.set('a', 1);
    c.set('b', 2);
    c.set('c', 3);
    expect(c.get('a')).toBeUndefined();
    expect(c.get('b')).toBe(2);
    expect(c.get('c')).toBe(3);
  });

  it('keeps a recently read entry (LRU)', () => {
    const c = ttlCache<number>(2, 1000);
    c.set('a', 1);
    c.set('b', 2);
    c.get('a');
    c.set('c', 3);
    expect(c.get('a')).toBe(1);
    expect(c.get('b')).toBeUndefined();
  });

  it('overwriting a key does not evict another and restarts the ttl', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-10T00:00:00Z'));
    const c = ttlCache<number>(2, 1000);
    c.set('a', 1);
    c.set('b', 2);
    vi.advanceTimersByTime(800);
    c.set('a', 10);
    vi.advanceTimersByTime(800);
    expect(c.get('a')).toBe(10);
    expect(c.get('b')).toBeUndefined();
  });
});
