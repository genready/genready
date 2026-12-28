import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../utils/ipSafety', () => ({
  resolveSafeIps: vi.fn(),
}));

import { resolveSafeIps } from '../utils/ipSafety';
import { fetchWithTiming, fetchWithTimeout } from '../utils/fetchWithTimeout';

/**
 * What the crawlability report calls the server's response time has to be the
 * server's response time. Timing the whole `fetchWithTimeout` call charged the
 * site for our DNS lookups, our IP-safety checks, a fresh TLS handshake per
 * hop, and every redirect in the chain — measured from a single host in a
 * single region. A one-hop redirect was enough to inflate the reading 5x.
 */

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const mockResolve = vi.mocked(resolveSafeIps);
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  mockResolve.mockImplementation(async () => {
    await sleep(120); // DNS + safety validation
    return { safe: true, ips: [{ address: '93.184.216.34', family: 4 as const }] };
  });
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const response = (status: number, headers: Record<string, string> = {}) =>
  ({ status, ok: status < 400, headers: new Headers(headers), text: async () => 'body' }) as any;

describe('timing excludes what the site is not responsible for', () => {
  it('does not charge the site for DNS and safety resolution', async () => {
    fetchMock.mockImplementation(async () => {
      await sleep(40);
      return response(200);
    });

    const { timing } = await fetchWithTiming('https://example.com/', {}, 10000);

    // ~40ms of server, ~120ms of lookup. The reported figure is the former.
    expect(timing.serverResponseMs).toBeLessThan(110);
    expect(timing.dnsMs).toBeGreaterThanOrEqual(100);
    expect(timing.totalMs).toBeGreaterThanOrEqual(timing.serverResponseMs);
  });

  it('reports only the final hop when the request is redirected', async () => {
    let call = 0;
    fetchMock.mockImplementation(async () => {
      call++;
      if (call === 1) {
        await sleep(150); // the redirecting hop
        return response(301, { location: 'https://www.example.com/' });
      }
      await sleep(30); // the hop that actually serves the page
      return response(200);
    });

    const { timing, response: res } = await fetchWithTiming('https://example.com/', {}, 10000);

    expect(res.status).toBe(200);
    expect(timing.redirectCount).toBe(1);
    expect(timing.serverResponseMs).toBeLessThan(120);
    // The whole journey is still recorded, just not billed as response time.
    expect(timing.totalMs).toBeGreaterThan(timing.serverResponseMs);
  });

  it('counts every hop in redirectCount', async () => {
    let call = 0;
    fetchMock.mockImplementation(async () => {
      call++;
      if (call <= 2) return response(302, { location: `https://example.com/hop${call}` });
      return response(200);
    });

    const { timing } = await fetchWithTiming('https://example.com/', {}, 10000);
    expect(timing.redirectCount).toBe(2);
  });

  it('reports a plain fast response as fast', async () => {
    fetchMock.mockImplementation(async () => response(200));
    const { timing } = await fetchWithTiming('https://example.com/', {}, 10000);
    expect(timing.serverResponseMs).toBeLessThan(50);
    expect(timing.redirectCount).toBe(0);
  });
});

describe('the existing fetch helper is unchanged', () => {
  it('still returns the response directly', async () => {
    fetchMock.mockImplementation(async () => response(200));
    const res = await fetchWithTimeout('https://example.com/', {}, 10000);
    expect(res.status).toBe(200);
  });

  it('still rejects an unsafe host', async () => {
    mockResolve.mockResolvedValue({ safe: false, reason: 'resolves to private IP' });
    await expect(fetchWithTimeout('https://internal/', {}, 10000)).rejects.toThrow(/unsafe/i);
  });
});

describe('a request that may go only to some hosts', () => {
  const chain = (...locations: string[]) => {
    for (const location of locations) fetchMock.mockResolvedValueOnce(response(302, { location }));
    fetchMock.mockResolvedValue(response(200));
  };
  const asked = () => fetchMock.mock.calls.map(([url]) => url);
  const isOwn = async (url: string) => /(^|\.)own\.test$/.test(new URL(url).hostname);
  const get = (allow: (url: string) => Promise<boolean>) =>
    fetchWithTiming('http://own.test/', {}, 10_000, 5, allow);

  beforeEach(() => {
    mockResolve.mockResolvedValue({ safe: true, ips: [{ address: '93.184.216.34', family: 4 }] });
  });

  it('sends nothing to another site that a redirect names', async () => {
    chain('https://other.test/');
    await expect(get(isOwn)).rejects.toThrow('other.test');
    expect(asked()).toEqual(['http://own.test/']);
  });

  it('follows a redirect to https and to www', async () => {
    chain('https://own.test/', 'https://www.own.test/');
    expect((await get(isOwn)).response.status).toBe(200);
    expect(asked()).toEqual(['http://own.test/', 'https://own.test/', 'https://www.own.test/']);
  });

  it('stops at another site in the middle of a chain', async () => {
    chain('https://other.test/', 'https://own.test/');
    await expect(get(isOwn)).rejects.toThrow();
    expect(asked()).toEqual(['http://own.test/']);
  });

  it('stops when the check fails', async () => {
    chain('https://own.test/');
    await expect(get(() => Promise.reject(new Error('no answer')))).rejects.toThrow();
    expect(asked()).toEqual(['http://own.test/']);
  });

  it('follows every redirect without the check, as before', async () => {
    chain('https://other.test/');
    await fetchWithTiming('http://own.test/', {}, 10_000);
    expect(asked()).toEqual(['http://own.test/', 'https://other.test/']);
  });
});
