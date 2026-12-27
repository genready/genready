import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  cacheGet,
  cacheSet,
  cachePurgeSection,
  cacheSetter,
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

  it('purges a list with its pages, HTML and markdown, without touching the rest', () => {
    const keys = ['/a', '/a/1', 'md:/a', 'md:/a/1', '/ab', '/b/a', 'md:/b'];
    for (const key of keys) cacheSet(key, 'x', 1000);
    cachePurgeSection('/a');
    expect(keys.filter((key) => cacheGet(key))).toEqual(['/ab', '/b/a', 'md:/b']);
  });

  it('does not store a page whose data was loaded before a purge', () => {
    const early = cacheSetter();
    cachePurgeSection('/a');
    early('/a/1', 'old', 1000);
    expect(cacheGet('/a/1')).toBeNull();
    cacheSetter()('/a/1', 'new', 1000);
    expect(cacheGet('/a/1')).toBe('new');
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
    expect(applyNonce(cached, 'abc123')).toBe(
      '<script nonce="abc123">x</script><script nonce="abc123">y</script>',
    );
  });
});
