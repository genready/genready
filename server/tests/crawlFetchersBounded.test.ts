import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../utils/fetchWithTimeout', () => ({ fetchWithTimeout: vi.fn() }));
vi.mock('../utils/hostCache', () => ({
  hostCache: { get: vi.fn().mockReturnValue(null), set: vi.fn(), clearHost: vi.fn() },
}));

import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import { hostCache } from '../utils/hostCache';
import { fetchRobotsTxt, fetchSitemap } from '../utils/crawlFetchers';

/**
 * The scan used to read robots.txt and sitemaps with `response.text()`, which
 * has no size limit and no deadline once the headers are in. One huge or
 * slow-drip file could hold a request and its memory open on the single
 * production process, and the host cache would then keep the whole thing.
 */

const mockFetch = vi.mocked(fetchWithTimeout);
const mockCache = vi.mocked(hostCache);

/** A body of `total` bytes of `a`, served in 64 KiB chunks, recording a cancel. */
function streamed(total: number) {
  const chunk = new Uint8Array(64 * 1024).fill(0x61);
  const state = { cancelled: false, sent: 0 };
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (state.sent >= total) {
        controller.close();
        return;
      }
      const size = Math.min(chunk.byteLength, total - state.sent);
      state.sent += size;
      controller.enqueue(chunk.subarray(0, size));
    },
    cancel() {
      state.cancelled = true;
    },
  });
  return { response: new Response(stream, { status: 200 }), state };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockCache.get.mockReturnValue(null);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('scan reads are bounded', () => {
  it('reads robots.txt only up to 500 KiB, the part Google reads, and keeps whole lines', async () => {
    // 19-byte lines don't divide 500 KiB, so the cut lands mid-line. A partial
    // `Disallow: /tmp/abc` could read as `Disallow: /`, so it must be dropped.
    const line = 'Disallow: /tmp/abc\n';
    const body = line.repeat(Math.ceil((2 * 1024 * 1024) / line.length));
    mockFetch.mockResolvedValue(new Response(body, { status: 200 }));

    const r = await fetchRobotsTxt('example.com', 'https://example.com');

    expect(r.status).toBe('success');
    expect(r.content!.length).toBeLessThanOrEqual(500 * 1024);
    expect(r.content!.length).toBe(Math.floor((500 * 1024) / line.length) * line.length);
    expect(r.content!.endsWith('\n')).toBe(true);
    expect(mockCache.set).toHaveBeenCalledWith('example.com', 'robots.txt', r.content, 'success');
  });

  it('reads a large but valid sitemap whole, without keeping it in the host cache', async () => {
    const { response } = streamed(12 * 1024 * 1024);
    mockFetch.mockResolvedValue(response);

    const r = await fetchSitemap('example.com', 'https://example.com/sitemap.xml');

    expect(r.status).toBe('success');
    expect(r.content).toHaveLength(12 * 1024 * 1024);
    // 100 cache slots of up to 50 MB each would not fit in the 900 MB process.
    expect(mockCache.set).not.toHaveBeenCalled();
  });

  it('still caches an ordinary sitemap', async () => {
    mockFetch.mockResolvedValue(new Response('<urlset></urlset>', { status: 200 }));
    await fetchSitemap('example.com', 'https://example.com/sitemap.xml');
    expect(mockCache.set).toHaveBeenCalledTimes(1);
  });

  it('reports a cut-off robots.txt with no line break as unverified, not as allow-all', async () => {
    const { response } = streamed(2 * 1024 * 1024);
    mockFetch.mockResolvedValue(response);

    const r = await fetchRobotsTxt('example.com', 'https://example.com');

    expect(r).toEqual({ content: null, status: 'error' });
    expect(mockCache.set).not.toHaveBeenCalled();
  });

  it('stops at 50 MB, the sitemap protocol limit, and says so without caching it', async () => {
    const { response, state } = streamed(51 * 1024 * 1024);
    mockFetch.mockResolvedValue(response);

    const r = await fetchSitemap('example.com', 'https://example.com/sitemap.xml');

    expect(r).toEqual({ content: null, status: 'error', truncated: true });
    expect(state.cancelled).toBe(true);
    expect(mockCache.set).not.toHaveBeenCalled();
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('reads a small file whole', async () => {
    mockFetch.mockResolvedValue(new Response('User-agent: *\nAllow: /', { status: 200 }));
    const r = await fetchRobotsTxt('example.com', 'https://example.com');
    expect(r).toEqual({ content: 'User-agent: *\nAllow: /', status: 'success' });
  });

  it('gives up on a body that never finishes and reports "error", not "not_found"', async () => {
    vi.useFakeTimers();
    const cancels: boolean[] = [];
    mockFetch.mockImplementation(async () => {
      const index = cancels.push(false) - 1;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('User-agent: *\n'));
        },
        cancel() {
          cancels[index] = true;
        },
      });
      return new Response(stream, { status: 200 });
    });

    const pending = fetchRobotsTxt('example.com', 'https://example.com');
    await vi.advanceTimersByTimeAsync(15_001);
    await vi.advanceTimersByTimeAsync(15_001);
    const r = await pending;

    expect(r.status).toBe('error');
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(cancels).toEqual([true, true]);
    expect(mockCache.set).not.toHaveBeenCalled();
  });
});
