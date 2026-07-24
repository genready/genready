import { describe, test, expect, vi, afterEach } from 'vitest';

// fetchWithTimeout.ts (via ipSafety.ts) resolves hostnames through
// dns/promises — mock it so we can deterministically simulate a hostname
// that resolves publicly and one that resolves to a private IP, without
// depending on real DNS or real internal infrastructure.
vi.mock('dns/promises', () => ({
  default: {
    resolve4: vi.fn(),
    resolve6: vi.fn(),
  },
}));

import dns from 'dns/promises';
import { fetchWithTimeout, UnsafeRedirectError } from './fetchWithTimeout';

const mockResolve4 = dns.resolve4 as unknown as ReturnType<typeof vi.fn>;
const mockResolve6 = dns.resolve6 as unknown as ReturnType<typeof vi.fn>;

function stubDns(map: Record<string, string[]>) {
  mockResolve4.mockImplementation(async (hostname: string) => map[hostname] ?? []);
  mockResolve6.mockResolvedValue([]);
}

describe('fetchWithTimeout SSRF protections', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  test('rejects a redirect to a private IP without ever fetching it', async () => {
    stubDns({
      'public.example.test': ['93.184.216.34'],
      'internal.example.test': ['10.0.0.5'],
    });

    let fetchCallCount = 0;
    globalThis.fetch = vi.fn(async (input: any) => {
      fetchCallCount++;
      const url = typeof input === 'string' ? input : input.url;
      if (url.includes('public.example.test')) {
        return new Response(null, {
          status: 302,
          headers: { location: 'http://internal.example.test/secret' },
        });
      }
      throw new Error('SHOULD NOT REACH: redirect target was fetched despite being unsafe');
    }) as unknown as typeof fetch;

    await expect(fetchWithTimeout('http://public.example.test/', {}, 3000)).rejects.toThrow(
      UnsafeRedirectError,
    );

    // Only the first hop should ever have been attempted — the redirect
    // target must be validated BEFORE it's dialed, not after a response
    // comes back from it.
    expect(fetchCallCount).toBe(1);
  });

  test('rejects a redirect to a cloud metadata endpoint', async () => {
    stubDns({
      'public.example.test': ['93.184.216.34'],
    });

    globalThis.fetch = vi.fn(async (input: any) => {
      const url = typeof input === 'string' ? input : input.url;
      if (url.includes('public.example.test')) {
        return new Response(null, {
          status: 302,
          headers: { location: 'http://169.254.169.254/latest/meta-data/' },
        });
      }
      throw new Error('SHOULD NOT REACH');
    }) as unknown as typeof fetch;

    await expect(fetchWithTimeout('http://public.example.test/', {}, 3000)).rejects.toThrow(
      UnsafeRedirectError,
    );
  });

  test('rejects an initial request whose hostname resolves to a private IP', async () => {
    stubDns({ 'rebinding.example.test': ['127.0.0.1'] });

    globalThis.fetch = vi.fn(async () => {
      throw new Error('SHOULD NOT REACH: fetch must not be called for an unsafe hostname');
    }) as unknown as typeof fetch;

    await expect(fetchWithTimeout('http://rebinding.example.test/', {}, 3000)).rejects.toThrow(
      UnsafeRedirectError,
    );
  });

  test('follows a redirect chain that stays on public IPs', async () => {
    stubDns({
      'public.example.test': ['93.184.216.34'],
      // 1.1.1.1 (Cloudflare public DNS) — a real, unambiguously public IP.
      // Deliberately not using a 203.0.113.0/24 "documentation" address
      // here: ipaddr.js correctly classifies TEST-NET ranges as non-public,
      // so one would make this fixture wrong, not the code under test.
      'public-two.example.test': ['1.1.1.1'],
    });

    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (input: any) => {
      const url = typeof input === 'string' ? input : input.url;
      calls.push(url);
      if (url.includes('public.example.test')) {
        return new Response(null, {
          status: 302,
          headers: { location: 'http://public-two.example.test/final' },
        });
      }
      return new Response('ok', { status: 200 });
    }) as unknown as typeof fetch;

    const res = await fetchWithTimeout('http://public.example.test/', {}, 3000);
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(2);
  });

  test('rejects non-http(s) protocols', async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new Error('SHOULD NOT REACH');
    }) as unknown as typeof fetch;

    await expect(fetchWithTimeout('file:///etc/passwd', {}, 3000)).rejects.toThrow(
      UnsafeRedirectError,
    );
  });
});
