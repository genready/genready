import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../utils/fetchWithTimeout', async () => {
  const actual = await vi.importActual<typeof import('../utils/fetchWithTimeout')>(
    '../utils/fetchWithTimeout',
  );
  return { ...actual, fetchWithTimeout: vi.fn() };
});

const cache = new Map<string, { content: string | null; status: string }>();
vi.mock('../utils/hostCache', () => ({
  hostCache: {
    get: vi.fn((host: string, key: string) => cache.get(`${host}:${key}`) ?? null),
    set: vi.fn((host: string, key: string, content: string | null, status: string) =>
      cache.set(`${host}:${key}`, { content, status }),
    ),
  },
}));

import { fetchWithTimeout, UnsafeRedirectError } from '../utils/fetchWithTimeout';
import { detectMarkdownForAgents } from '../services/agentChecks/markdownForAgents';
import { MD_ACCEPT_HEADER } from '@shared/agentReadiness';

const mockFetch = vi.mocked(fetchWithTimeout);
const PAGE = new URL('https://example.com/docs/page');
const MD = '# Docs page\n\n' + 'Real content for agents to read. '.repeat(5);
const HTML = '<html><head></head><body><h1>Docs page</h1>' + 'x'.repeat(2000) + '</body></html>';

function res(status: number, body: string, headers: Record<string, string> = {}): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(headers),
    body: null,
    text: async () => body,
  } as unknown as Response;
}

beforeEach(() => {
  cache.clear();
  mockFetch.mockReset();
});

describe('detectMarkdownForAgents', () => {
  it('detects negotiation and records the evidence', async () => {
    mockFetch.mockResolvedValue(
      res(200, MD, {
        'content-type': 'text/markdown; charset=utf-8',
        vary: 'Accept',
        'x-markdown-tokens': '120',
        'x-original-tokens': '900',
      }),
    );
    const r = await detectMarkdownForAgents(PAGE, HTML);
    expect(r.status).toBe('detected');
    expect(mockFetch.mock.calls[0][1]?.headers).toMatchObject({ Accept: MD_ACCEPT_HEADER });
    expect(r.details).toMatchObject({
      source: 'negotiation',
      reason: null,
      warnings: [],
      status: 200,
      vary: 'Accept',
      markdownTokens: 120,
      originalTokens: 900,
      htmlBytes: Buffer.byteLength(HTML),
      alternateUrl: null,
    });
    expect(r.message).toMatch(/sends a markdown version/);
  });

  it('keeps a detected page detected when Vary is missing, with a warning', async () => {
    mockFetch.mockResolvedValue(res(200, MD, { 'content-type': 'text/markdown' }));
    const r = await detectMarkdownForAgents(PAGE, HTML);
    expect(r.status).toBe('detected');
    expect((r.details as { warnings: string[] }).warnings).toEqual(['vary_missing']);
  });

  it('falls back to a working .md link in the HTML', async () => {
    const html =
      '<html><head><link rel="alternate" type="text/markdown" href="/docs/page.md"></head></html>';
    mockFetch.mockImplementation(async (url: string) =>
      url.endsWith('.md')
        ? res(200, MD, { 'content-type': 'text/markdown' })
        : res(200, html, { 'content-type': 'text/html' }),
    );
    const r = await detectMarkdownForAgents(PAGE, html);
    expect(r.status).toBe('detected');
    expect(r.details).toMatchObject({
      source: 'alternate',
      alternateUrl: 'https://example.com/docs/page.md',
      warnings: [],
    });
    expect(r.message).toMatch(/\.md link/);
  });

  it('finds a .md link in the Link header only', async () => {
    mockFetch.mockImplementation(async (url: string) =>
      url.endsWith('.md')
        ? res(200, MD, { 'content-type': 'text/markdown' })
        : res(200, HTML, {
            'content-type': 'text/html',
            link: '</docs/page.md>; rel="alternate"; type="text/markdown"',
          }),
    );
    const r = await detectMarkdownForAgents(PAGE, HTML);
    expect(r.details).toMatchObject({ source: 'alternate' });
  });

  it('reports a broken .md link with both reasons', async () => {
    const html = '<link rel="alternate" type="text/markdown" href="/docs/page.md">';
    mockFetch.mockImplementation(async (url: string) =>
      url.endsWith('.md')
        ? res(404, 'Not Found', { 'content-type': 'text/plain' })
        : res(200, html, { 'content-type': 'text/html' }),
    );
    const r = await detectMarkdownForAgents(PAGE, html);
    expect(r.status).toBe('not_detected');
    expect(r.details).toMatchObject({
      reason: 'alternate_broken',
      negotiationReason: 'html_returned',
      alternateReason: 'http_error',
      status: 404,
    });
  });

  it('reports an unsafe .md link redirect as alternate_broken, not a crash', async () => {
    const html = '<link rel="alternate" type="text/markdown" href="https://example.com/x.md">';
    mockFetch.mockImplementation(async (url: string) => {
      if (url.endsWith('.md')) throw new UnsafeRedirectError('private address');
      return res(200, html, { 'content-type': 'text/html' });
    });
    const r = await detectMarkdownForAgents(PAGE, html);
    expect(r.status).toBe('not_detected');
    expect(r.details).toMatchObject({
      reason: 'alternate_broken',
      alternateReason: 'unsafe_redirect',
    });
  });

  it('clears the page evidence when the .md fetch throws', async () => {
    const html = '<link rel="alternate" type="text/markdown" href="/docs/page.md">';
    mockFetch.mockImplementation(async (url: string) => {
      if (url.endsWith('.md')) throw new Error('ECONNRESET');
      return res(200, html, { 'content-type': 'text/html', vary: 'Accept' });
    });
    const r = await detectMarkdownForAgents(PAGE, html);
    expect(r.status).toBe('not_detected');
    expect(r.details).toMatchObject({
      reason: 'alternate_broken',
      negotiationReason: 'html_returned',
      alternateReason: 'fetch_error',
      alternateUrl: 'https://example.com/docs/page.md',
      status: null,
      contentType: null,
      vary: null,
      markdownBytes: null,
      savingsPct: null,
      preview: null,
      markdownTokens: null,
      originalTokens: null,
      warnings: [],
    });
  });

  it('caps contentType, vary and alternateUrl at 500 characters', async () => {
    const long = 'a'.repeat(5000);
    const href = `/docs/${long}.md`;
    const html = `<link rel="alternate" type="text/markdown" href="${href}">`;
    mockFetch.mockImplementation(async (url: string) =>
      url.endsWith('.md')
        ? res(404, 'no', { 'content-type': `text/plain; x=${long}`, vary: long })
        : res(200, html, { 'content-type': `text/html; x=${long}`, vary: long }),
    );
    const r = await detectMarkdownForAgents(PAGE, html);
    const d = r.details as { contentType: string; vary: string; alternateUrl: string };
    expect(d.contentType.length).toBeLessThanOrEqual(500);
    expect(d.vary.length).toBeLessThanOrEqual(500);
    expect(d.alternateUrl.length).toBeLessThanOrEqual(500);
    expect(mockFetch.mock.calls[1][0]).toContain(long);
  });

  it('does not read the body of an HTML response, so a stalled body cannot time out the check', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('<html>'));
      },
    });
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
      body: stream,
      text: async () => '',
    } as unknown as Response);
    const started = Date.now();
    const r = await detectMarkdownForAgents(PAGE, HTML, { userAgent: 'x', timeoutMs: 50 });
    expect(r.status).toBe('not_detected');
    expect(r.details).toMatchObject({ reason: 'html_returned' });
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('ignores a non-http .md link', async () => {
    const html = '<link rel="alternate" type="text/markdown" href="javascript:alert(1)">';
    mockFetch.mockResolvedValue(res(200, html, { 'content-type': 'text/html' }));
    const r = await detectMarkdownForAgents(PAGE, html);
    expect(r.details).toMatchObject({ reason: 'html_returned', alternateUrl: null });
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['timeout', new Error('Request timeout after 3000ms')],
    ['unsafe_redirect', new UnsafeRedirectError('private')],
    ['fetch_error', new Error('ECONNRESET')],
  ] as const)('returns unknown with %s', async (reason, err) => {
    mockFetch.mockRejectedValue(err);
    const r = await detectMarkdownForAgents(PAGE, HTML);
    expect(r.status).toBe('unknown');
    expect(r.details).toMatchObject({ reason });
  });

  it('caps the body at 2 MB without buffering the rest', async () => {
    const chunk = new TextEncoder().encode('# Big\n' + 'z'.repeat(1024 * 1024));
    let pulls = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls++;
        if (pulls > 10) controller.close();
        else controller.enqueue(chunk);
      },
    });
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'text/markdown', vary: 'Accept' }),
      body: stream,
      text: async () => {
        throw new Error('must not read the full body');
      },
    } as unknown as Response);
    const r = await detectMarkdownForAgents(PAGE, HTML);
    expect(r.status).toBe('detected');
    expect(r.details).toMatchObject({ markdownBytesCapped: true });
    expect(pulls).toBeLessThan(10);
  });

  it('times out when headers arrive but the body stalls', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('# Slow\n'));
      },
    });
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'text/markdown', vary: 'Accept' }),
      body: stream,
      text: async () => '',
    } as unknown as Response);
    const started = Date.now();
    const r = await detectMarkdownForAgents(PAGE, HTML, { userAgent: 'x', timeoutMs: 50 });
    expect(r.status).toBe('unknown');
    expect(r.details).toMatchObject({ reason: 'timeout' });
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('returns the evidence from the cache on a second call', async () => {
    mockFetch.mockResolvedValue(res(200, MD, { 'content-type': 'text/markdown', vary: 'Accept' }));
    const first = await detectMarkdownForAgents(PAGE, HTML);
    const second = await detectMarkdownForAgents(PAGE, HTML);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(second).toEqual(first);
    expect([...cache.keys()][0]).toBe('example.com:agent:md-for-agents:v2:/docs/page');
  });
});

describe('a probe that got no answer', () => {
  it('is not cached, so the next scan asks again', async () => {
    mockFetch.mockRejectedValueOnce(new Error('Request timeout after 3000ms'));
    expect((await detectMarkdownForAgents(PAGE, HTML)).status).toBe('unknown');
    mockFetch.mockResolvedValue(res(200, MD, { 'content-type': 'text/markdown', vary: 'Accept' }));
    expect((await detectMarkdownForAgents(PAGE, HTML)).status).toBe('detected');
  });
});
