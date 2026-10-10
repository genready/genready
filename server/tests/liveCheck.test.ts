import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockFetch } = vi.hoisted(() => ({ mockFetch: vi.fn() }));
vi.mock('../utils/fetchWithTimeout', () => ({ fetchSingleHop: mockFetch }));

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
  });

  it('sends the verifier User-Agent so WAFs do not block the request', async () => {
    mockFetch.mockResolvedValue(new Response('hello', { status: 200 }));
    await liveCheck('https://example.com', '/llms.txt', sha256('hello'));
    expect(mockFetch.mock.calls[0][1].headers['User-Agent']).toMatch(/^GenReady-Verifier\/1\.0/);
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

  describe('redirects', () => {
    const redirect = (to: string, status = 301) =>
      new Response(null, { status, headers: { location: to } });

    it('follows apex to www and reads the final hop', async () => {
      mockFetch
        .mockResolvedValueOnce(redirect('https://www.example.com/llms.txt'))
        .mockResolvedValueOnce(
          new Response('hi', { status: 200, headers: { age: '7', 'cf-cache-status': 'MISS' } }),
        );
      const r = await liveCheck('https://example.com', '/llms.txt', sha256('hi'));
      expect(r).toEqual({ status: 200, match: true, cache: { age: 7, cfCacheStatus: 'MISS' } });
      expect(mockFetch.mock.calls[1][0]).toBe('https://www.example.com/llms.txt');
    });

    it('follows www to apex, case-insensitively, and a path redirect', async () => {
      mockFetch
        .mockResolvedValueOnce(redirect('https://EXAMPLE.com/a', 302))
        .mockResolvedValueOnce(redirect('/b', 308))
        .mockResolvedValueOnce(new Response('hi', { status: 200 }));
      const r = await liveCheck('https://www.example.com', '/a', sha256('hi'));
      expect(r.match).toBe(true);
      expect(mockFetch.mock.calls[2][0]).toBe('https://example.com/b');
    });

    it('reports the final 404 after a same-site redirect', async () => {
      mockFetch
        .mockResolvedValueOnce(redirect('https://www.example.com/a'))
        .mockResolvedValueOnce(new Response('no', { status: 404 }));
      const r = await liveCheck('https://example.com', '/a', sha256('hi'));
      expect(r.status).toBe(404);
      expect(r.match).toBe(false);
    });

    it.each([
      'https://evil.com/a',
      'https://sub.example.com/a',
      'http://example.com/a',
      'https://example.com:8443/a',
      'https://user:pw@example.com/a',
      'https://example.com.evil.com/a',
    ])('refuses a redirect to %s', async (to) => {
      mockFetch.mockResolvedValueOnce(redirect(to));
      await expect(liveCheck('https://example.com', '/a', sha256('hi'))).rejects.toThrow();
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('refuses a redirect loop and the 4th hop', async () => {
      mockFetch.mockImplementation(async () => redirect('https://www.example.com/a'));
      await expect(liveCheck('https://example.com', '/a', sha256('hi'))).rejects.toThrow();
      // The first request plus 3 redirects.
      expect(mockFetch).toHaveBeenCalledTimes(4);
    });

    it('allows exactly 3 redirects', async () => {
      mockFetch
        .mockResolvedValueOnce(redirect('/1'))
        .mockResolvedValueOnce(redirect('/2'))
        .mockResolvedValueOnce(redirect('/3'))
        .mockResolvedValueOnce(new Response('hi', { status: 200 }));
      expect((await liveCheck('https://example.com', '/a', sha256('hi'))).match).toBe(true);
    });
  });
});
