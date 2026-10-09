import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockFetch } = vi.hoisted(() => ({ mockFetch: vi.fn() }));
vi.mock('../utils/fetchWithTimeout', () => ({ fetchWithTimeout: mockFetch }));

import { liveCheck, safeSitePath } from '../services/liveCheck';
import { sha256 } from '../services/findings/mergeDiff';

describe('safeSitePath', () => {
  it('accepts a site path with a query', () => {
    expect(safeSitePath('/llms.txt')).toBe('/llms.txt');
    expect(safeSitePath('/a/b?c=1')).toBe('/a/b?c=1');
  });
  it('refuses a path that leaves the site', () => {
    expect(safeSitePath('//evil.com/x')).toBeNull();
    expect(safeSitePath('https://evil.com/')).toBeNull();
    expect(safeSitePath('/\\evil.com')).toBeNull();
    expect(safeSitePath('llms.txt')).toBeNull();
  });
  it('refuses control characters and long paths', () => {
    expect(safeSitePath('/a\nb')).toBeNull();
    expect(safeSitePath('/a\tb')).toBeNull();
    expect(safeSitePath('/a\u0000b')).toBeNull();
    expect(safeSitePath('/a\u007fb')).toBeNull();
    expect(safeSitePath('/' + 'a'.repeat(2047))).not.toBeNull();
    expect(safeSitePath('/' + 'a'.repeat(2048))).toBeNull();
  });
});

describe('liveCheck', () => {
  beforeEach(() => mockFetch.mockReset());

  it('matches the live file and reads the cache headers', async () => {
    mockFetch.mockResolvedValue(
      new Response('hello', { status: 200, headers: { age: '120', 'cf-cache-status': 'HIT' } }),
    );
    const r = await liveCheck('https://example.com', '/llms.txt', sha256('hello'));
    expect(r).toEqual({ status: 200, match: true, cache: { age: 120, cfCacheStatus: 'HIT' } });
    expect(mockFetch.mock.calls[0][0]).toBe('https://example.com/llms.txt');
    // No redirects: one could end on another host.
    expect(mockFetch.mock.calls[0][3]).toBe(0);
  });

  it('compares the exact bytes, with no normalisation', async () => {
    mockFetch.mockResolvedValue(new Response('hello\r\n', { status: 200 }));
    expect((await liveCheck('https://example.com', '/a', sha256('hello\n'))).match).toBe(false);
    mockFetch.mockResolvedValue(new Response('hello\n ', { status: 200 }));
    expect((await liveCheck('https://example.com', '/a', sha256('hello\n'))).match).toBe(false);
  });

  it('hashes bytes that are not valid UTF-8 as they are', async () => {
    const bytes = new Uint8Array([0xff, 0xfe, 0x41]);
    mockFetch.mockResolvedValue(new Response(bytes, { status: 200 }));
    const { createHash } = await import('node:crypto');
    const expected = createHash('sha256').update(bytes).digest('hex');
    expect((await liveCheck('https://example.com', '/a', expected)).match).toBe(true);
  });

  it('reports a 404', async () => {
    mockFetch.mockResolvedValue(new Response('nope', { status: 404 }));
    const r = await liveCheck('https://example.com', '/llms.txt', sha256('hello'));
    expect(r.status).toBe(404);
    expect(r.match).toBe(false);
  });

  it('never matches a body over the size cap', async () => {
    const big = 'a'.repeat(512_001);
    mockFetch.mockResolvedValue(new Response(big, { status: 200 }));
    expect((await liveCheck('https://example.com', '/a', sha256(big))).match).toBe(false);
  });

  it('ignores a malformed Age header', async () => {
    mockFetch.mockResolvedValue(new Response('x', { status: 200, headers: { age: 'soon' } }));
    const r = await liveCheck('https://example.com', '/a', sha256('x'));
    expect(r.cache).toEqual({ age: null, cfCacheStatus: null });
  });

  it('refuses an unsafe path without fetching', async () => {
    await expect(
      liveCheck('https://example.com', '//evil.com/x', 'a'.repeat(64)),
    ).rejects.toThrow();
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
