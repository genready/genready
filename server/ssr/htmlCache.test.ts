import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  cacheGet,
  cacheSet,
  cachePurge,
  cacheClear,
  cacheSize,
  applyNonce,
  NONCE_PLACEHOLDER,
  MAX_ENTRIES,
} from './htmlCache';

beforeEach(() => cacheClear());
afterEach(() => vi.useRealTimers());

describe('htmlCache', () => {
  it('returns null on a miss and the html on a hit', () => {
    expect(cacheGet('/pricing')).toBeNull();
    cacheSet('/pricing', '<html>a</html>', 1000);
    expect(cacheGet('/pricing')).toBe('<html>a</html>');
  });

  it('expires entries after their ttl', () => {
    vi.useFakeTimers();
    cacheSet('/blog', '<html>b</html>', 1000);
    vi.advanceTimersByTime(1001);
    expect(cacheGet('/blog')).toBeNull();
  });

  it('never expires entries stored with a null ttl', () => {
    vi.useFakeTimers();
    cacheSet('/r/x-abc', '<html>r</html>', null);
    vi.advanceTimersByTime(90 * 24 * 60 * 60 * 1000);
    expect(cacheGet('/r/x-abc')).toBe('<html>r</html>');
  });

  it('purges a single key without touching the rest', () => {
    cacheSet('/a', 'a', 1000);
    cacheSet('/b', 'b', 1000);
    cachePurge('/a');
    expect(cacheGet('/a')).toBeNull();
    expect(cacheGet('/b')).toBe('b');
  });

  it('evicts the least recently used entry past the cap', () => {
    for (let i = 0; i < MAX_ENTRIES; i++) cacheSet(`/k${i}`, `v${i}`, null);
    cacheGet('/k0');
    cacheSet('/overflow', 'v', null);
    expect(cacheSize()).toBe(MAX_ENTRIES);
    expect(cacheGet('/k0')).toBe('v0');
    expect(cacheGet('/k1')).toBeNull();
  });

  it('substitutes all occurrences of the nonce into cached html', () => {
    const cached = `<script nonce="${NONCE_PLACEHOLDER}">x</script><script nonce="${NONCE_PLACEHOLDER}">y</script>`;
    expect(applyNonce(cached, 'abc123')).toBe('<script nonce="abc123">x</script><script nonce="abc123">y</script>');
  });

  it('stays within max size even when adding multiple entries that exceed capacity', () => {
    // Fill to MAX_ENTRIES
    for (let i = 0; i < MAX_ENTRIES; i++) cacheSet(`/k${i}`, `v${i}`, null);
    // Add multiple entries beyond capacity
    for (let i = 0; i < 10; i++) {
      cacheSet(`/overflow${i}`, `v${i}`, null);
      // Size should never exceed MAX_ENTRIES at any point
      expect(cacheSize()).toBeLessThanOrEqual(MAX_ENTRIES);
    }
    expect(cacheSize()).toBe(MAX_ENTRIES);
  });
});
