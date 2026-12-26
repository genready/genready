import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../utils/fetchWithTimeout', () => ({ fetchWithTimeout: vi.fn() }));
vi.mock('../utils/hostCache', () => ({
  hostCache: { get: vi.fn().mockReturnValue(null), set: vi.fn(), clearHost: vi.fn() },
}));

import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import { hostCache } from '../utils/hostCache';
import { fetchRobotsTxt, fetchSitemap } from '../utils/crawlFetchers';

/**
 * "We could not check" and "it is not there" are different findings, and the
 * pipeline used to collapse the first into the second. A 3-second budget that
 * has to cover DNS, TLS and every redirect hop is easy to miss, and missing it
 * told people to go and build a sitemap or an llms.txt they already had — and
 * docked the score for it.
 */

const mockFetch = vi.mocked(fetchWithTimeout);
const mockCache = vi.mocked(hostCache);

// Real Responses: the fetcher reads the body as a bounded stream, not via text().
const ok = (body: string) => new Response(body, { status: 200 });
const notOk = (status: number) => new Response('', { status });

beforeEach(() => {
  vi.clearAllMocks();
  mockCache.get.mockReturnValue(null);
});

describe('a transient failure is retried before it becomes a verdict', () => {
  it('retries once when robots.txt times out, and succeeds on the retry', async () => {
    mockFetch
      .mockRejectedValueOnce(new Error('Request timeout after 8000ms'))
      .mockResolvedValueOnce(ok('User-agent: *\nAllow: /'));

    const r = await fetchRobotsTxt('example.com', 'https://example.com');
    expect(r.status).toBe('success');
    expect(r.content).toContain('User-agent');
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('retries once when the sitemap times out, and succeeds on the retry', async () => {
    mockFetch
      .mockRejectedValueOnce(new Error('Request timeout after 8000ms'))
      .mockResolvedValueOnce(ok('<urlset></urlset>'));

    const r = await fetchSitemap('example.com', 'https://example.com/sitemap.xml');
    expect(r.status).toBe('success');
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('reports "error", not "not_found", when both attempts fail', async () => {
    mockFetch.mockRejectedValue(new Error('Request timeout after 8000ms'));
    const r = await fetchRobotsTxt('example.com', 'https://example.com');
    expect(r.status).toBe('error');
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('does not retry a definitive 404 — that is an answer, not a failure', async () => {
    mockFetch.mockResolvedValue(notOk(404));
    const r = await fetchSitemap('example.com', 'https://example.com/sitemap.xml');
    expect(r.status).toBe('not_found');
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('gives the fetch a budget bigger than a slow handshake', async () => {
    mockFetch.mockResolvedValue(ok('User-agent: *'));
    await fetchRobotsTxt('example.com', 'https://example.com');
    expect(mockFetch.mock.calls[0][2]).toBeGreaterThanOrEqual(8000);
  });
});

describe('a failed check is not cached as a finding', () => {
  it('does not write an error result into the host cache', async () => {
    // A cached error poisons every later page on the same host for its TTL,
    // turning one unlucky moment into a run of wrong reports.
    mockFetch.mockRejectedValue(new Error('Request timeout after 8000ms'));
    await fetchRobotsTxt('example.com', 'https://example.com');
    expect(mockCache.set.mock.calls.filter((c) => c[3] === 'error')).toHaveLength(0);
  });

  it('still caches a successful fetch', async () => {
    mockFetch.mockResolvedValue(ok('User-agent: *'));
    await fetchRobotsTxt('example.com', 'https://example.com');
    expect(mockCache.set.mock.calls.some((c) => c[3] === 'success')).toBe(true);
  });

  it('still caches a definitive 404', async () => {
    mockFetch.mockResolvedValue(notOk(404));
    await fetchSitemap('example.com', 'https://example.com/sitemap.xml');
    expect(mockCache.set.mock.calls.some((c) => c[3] === 'not_found')).toBe(true);
  });
});

// ── End to end: what the report says and what it scores ─────────────────────

describe('an unverified check sits between present and absent', () => {
  it('scores an unreachable sitemap above an absent one and below a valid one', async () => {
    vi.resetModules();
    vi.doMock('../utils/crawlFetchers', async (original) => ({
      ...(await original<typeof import('../utils/crawlFetchers')>()),
      fetchRobotsTxt: vi.fn(),
      fetchSitemap: vi.fn(),
    }));
    vi.doMock('../services/wafDetector', () => ({
      detectWafBlocking: vi.fn().mockResolvedValue({
        status: 'Pass',
        message: 'ok',
        blockedUserAgents: [],
        responseCode: 200,
      }),
    }));
    vi.doMock('../services/schemaService', () => ({
      analyzeSchemaMarkup: vi.fn().mockResolvedValue({
        total_schemas_count: 0,
        detailed_schemas: [],
        schema_errors: [],
        schema_warnings: [],
        average_validation_score: 0,
        validation_summary: '',
      }),
    }));

    const fetchers = await import('../utils/crawlFetchers');
    const timeouts = await import('../utils/fetchWithTimeout');
    const { analyzeCrawlability } = await import('../services/crawlabilityAnalysis');

    vi.mocked(fetchers.fetchRobotsTxt).mockResolvedValue({
      content: 'User-agent: *\nAllow: /',
      status: 'success',
    });
    vi.mocked(timeouts.fetchWithTimeout).mockResolvedValue({
      ok: false,
      status: 404,
      text: async () => '',
      headers: new Headers(),
    } as any);

    const HTML = '<html><head><title>x</title></head><body><p>hi</p></body></html>';
    const extra = { ttfbMs: 100, normalStatusCode: 200 } as any;

    vi.mocked(fetchers.fetchSitemap).mockResolvedValue({
      content: '<urlset><url><loc>https://example.com/</loc></url></urlset>',
      status: 'success',
    });
    const valid = await analyzeCrawlability('https://example.com/p', HTML, extra);

    vi.mocked(fetchers.fetchSitemap).mockResolvedValue({ content: null, status: 'error' });
    const unreachable = await analyzeCrawlability('https://example.com/p', HTML, extra);

    vi.mocked(fetchers.fetchSitemap).mockResolvedValue({ content: null, status: 'not_found' });
    const absent = await analyzeCrawlability('https://example.com/p', HTML, extra);

    expect(unreachable.sitemapAnalysis.status).toBe('Warn');
    expect(unreachable.sitemapAnalysis.message).toMatch(/could not reach/i);
    expect(valid.rawScore).toBeGreaterThan(unreachable.rawScore);
    expect(unreachable.rawScore).toBeGreaterThan(absent.rawScore);
  });

  it('does not tell a site to publish an llms.txt it could not check', async () => {
    vi.resetModules();
    vi.doMock('../utils/crawlFetchers', async (original) => ({
      ...(await original<typeof import('../utils/crawlFetchers')>()),
      fetchRobotsTxt: vi.fn().mockResolvedValue({ content: null, status: 'not_found' }),
      fetchSitemap: vi.fn().mockResolvedValue({ content: null, status: 'not_found' }),
    }));
    vi.doMock('../services/wafDetector', () => ({
      detectWafBlocking: vi.fn().mockResolvedValue({
        status: 'Pass',
        message: 'ok',
        blockedUserAgents: [],
        responseCode: 200,
      }),
    }));
    vi.doMock('../services/schemaService', () => ({
      analyzeSchemaMarkup: vi.fn().mockResolvedValue({
        total_schemas_count: 0,
        detailed_schemas: [],
        schema_errors: [],
        schema_warnings: [],
        average_validation_score: 0,
        validation_summary: '',
      }),
    }));

    const timeouts = await import('../utils/fetchWithTimeout');
    const { analyzeCrawlability, scoreLlmsTxt } = await import('../services/crawlabilityAnalysis');

    vi.mocked(timeouts.fetchWithTimeout).mockRejectedValue(
      new Error('Request timeout after 8000ms'),
    );

    const report = await analyzeCrawlability(
      'https://example.com/p',
      '<html><head><title>x</title></head><body><p>hi</p></body></html>',
      { ttfbMs: 100, normalStatusCode: 200 } as any,
    );

    expect(report.llmTxtAnalysis.checked).toBe(false);
    expect(report.llmTxtAnalysis.message).toMatch(/could not reach/i);
    expect(report.llmTxtAnalysis.message).not.toMatch(/no llms\.txt file found/i);
    expect(scoreLlmsTxt(report.llmTxtAnalysis)).toBeGreaterThan(
      scoreLlmsTxt({ ...report.llmTxtAnalysis, checked: true }),
    );
  });
});

describe('a server error is not a missing file', () => {
  const status = (code: number) => ({ ok: false, status: code, headers: new Headers() }) as never;

  it('reports a robots.txt that answers 503 as unavailable, with the status', async () => {
    mockFetch.mockResolvedValue(status(503));
    const r = await fetchRobotsTxt('example.com', 'https://example.com');
    expect(r.status).toBe('error');
    expect(r.httpStatus).toBe(503);
  });

  it('tries a 503 a second time before it gives up', async () => {
    mockFetch
      .mockResolvedValueOnce(status(503))
      .mockResolvedValueOnce(ok('User-agent: *\nAllow: /'));
    const r = await fetchRobotsTxt('example.com', 'https://example.com');
    expect(r.status).toBe('success');
  });

  it('reads a 429 the same way: the server did not answer the question', async () => {
    mockFetch.mockResolvedValue(status(429));
    const r = await fetchRobotsTxt('example.com', 'https://example.com');
    expect(r.status).toBe('error');
    expect(r.httpStatus).toBe(429);
  });

  it('does not cache a server error as the answer for the host', async () => {
    mockFetch.mockResolvedValue(status(503));
    await fetchRobotsTxt('example.com', 'https://example.com');
    expect(mockCache.set).not.toHaveBeenCalled();
  });

  it('still reads a 403 as no usable file, which crawlers treat as allow-all', async () => {
    mockFetch.mockResolvedValue(status(403));
    const r = await fetchRobotsTxt('example.com', 'https://example.com');
    expect(r.status).toBe('not_found');
  });
});
