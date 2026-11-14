import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock fetchWithTimeout — the only network dependency
vi.mock('../utils/fetchWithTimeout', () => ({
  fetchWithTimeout: vi.fn(),
}));

// Mock hostCache — always miss, record sets
vi.mock('../utils/hostCache', () => ({
  hostCache: {
    get: vi.fn().mockReturnValue(null),
    set: vi.fn(),
    clearHost: vi.fn(),
  },
}));

import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import { analyzeAgentReadiness } from '../services/agentReadinessAnalysis';

const mockFetch = vi.mocked(fetchWithTimeout);

// ── Response stubs ──────────────────────────────────────────────────────
function res(status: number, body: string, contentType: string): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': contentType }),
    text: async () => body,
    // The detectors read the stream with a byte cap (readBoundedBody).
    body: new Response(body).body,
  } as unknown as Response;
}
const json = (obj: unknown) => res(200, JSON.stringify(obj), 'application/json');
const spaHtml = () => res(200, '<!doctype html><html><body>app</body></html>', 'text/html');
const notFound = () => res(404, 'Not Found', 'text/plain');

/** Route mock: map URL substrings to responses; everything else 404. */
function routeFetch(routes: Record<string, Response | (() => Response)>) {
  mockFetch.mockImplementation(async (url: string) => {
    for (const [fragment, r] of Object.entries(routes)) {
      if (url.includes(fragment)) return typeof r === 'function' ? r() : r;
    }
    return notFound();
  });
}

const URL_UNDER_TEST = 'https://example.com/page';
const PLAIN_HTML = '<html><body><h1>Hello</h1></body></html>';

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(fetchWithTimeout).mockReset();
});

describe('MCP server card detector', () => {
  it('detects a valid server card at the primary path', async () => {
    routeFetch({
      '/.well-known/mcp/server-card.json': json({
        name: 'Example MCP',
        transport: 'streamable-http',
        endpoint: 'https://example.com/mcp',
      }),
    });
    const report = await analyzeAgentReadiness(URL_UNDER_TEST, PLAIN_HTML);
    expect(report.mcpServerCard.status).toBe('detected');
  });

  it('falls back to /.well-known/mcp.json when server-card.json is missing', async () => {
    routeFetch({
      '/.well-known/mcp/server-card.json': notFound(),
      '/.well-known/mcp.json': json({ name: 'Example MCP', url: 'https://example.com/mcp' }),
    });
    const report = await analyzeAgentReadiness(URL_UNDER_TEST, PLAIN_HTML);
    expect(report.mcpServerCard.status).toBe('detected');
    expect(report.mcpServerCard.details?.path).toBe('/.well-known/mcp.json');
  });

  it('records OAuth discovery enrichment when card is detected', async () => {
    routeFetch({
      '/.well-known/mcp/server-card.json': json({ name: 'X', endpoint: '/mcp' }),
      '/.well-known/oauth-authorization-server': json({ issuer: 'https://example.com' }),
    });
    const report = await analyzeAgentReadiness(URL_UNDER_TEST, PLAIN_HTML);
    expect(report.mcpServerCard.details?.oauthDiscovery).toBe(true);
  });

  it('rejects SPA catch-all HTML at the well-known path', async () => {
    routeFetch({ '/.well-known/mcp': spaHtml() });
    const report = await analyzeAgentReadiness(URL_UNDER_TEST, PLAIN_HTML);
    expect(report.mcpServerCard.status).toBe('not_detected');
  });

  it('rejects valid JSON missing required fields', async () => {
    routeFetch({ '/.well-known/mcp/server-card.json': json({ hello: 'world' }) });
    const report = await analyzeAgentReadiness(URL_UNDER_TEST, PLAIN_HTML);
    expect(report.mcpServerCard.status).toBe('not_detected');
  });
});

describe('A2A agent card detector', () => {
  it('detects a valid card at agent-card.json', async () => {
    routeFetch({
      '/.well-known/agent-card.json': json({
        name: 'Example Agent',
        url: 'https://example.com/a2a',
        skills: [{ id: 'search', name: 'Search' }],
      }),
    });
    const report = await analyzeAgentReadiness(URL_UNDER_TEST, PLAIN_HTML);
    expect(report.a2aAgentCard.status).toBe('detected');
  });

  it('detects legacy agent.json fallback', async () => {
    routeFetch({
      '/.well-known/agent-card.json': notFound(),
      '/.well-known/agent.json': json({ name: 'Legacy', url: 'https://example.com/a2a' }),
    });
    const report = await analyzeAgentReadiness(URL_UNDER_TEST, PLAIN_HTML);
    expect(report.a2aAgentCard.status).toBe('detected');
  });
});

describe('Agent Skills / UCP / x402 detectors', () => {
  it('detects a valid skills index', async () => {
    routeFetch({
      '/.well-known/skills/index.json': json({
        skills: [{ name: 'booking', description: 'Book an appointment' }],
      }),
    });
    const report = await analyzeAgentReadiness(URL_UNDER_TEST, PLAIN_HTML);
    expect(report.agentSkillsIndex.status).toBe('detected');
  });

  it('rejects a skills index with an empty skills array', async () => {
    routeFetch({ '/.well-known/skills/index.json': json({ skills: [] }) });
    const report = await analyzeAgentReadiness(URL_UNDER_TEST, PLAIN_HTML);
    expect(report.agentSkillsIndex.status).toBe('not_detected');
  });

  it('detects a valid UCP manifest', async () => {
    routeFetch({
      '/.well-known/ucp': json({
        version: '2026-01-12',
        services: { 'dev.ucp.shopping': { version: '1.0' } },
      }),
    });
    const report = await analyzeAgentReadiness(URL_UNDER_TEST, PLAIN_HTML);
    expect(report.ucp.status).toBe('detected');
  });

  it('detects a valid x402 manifest', async () => {
    routeFetch({
      '/.well-known/x402.json': json({
        x402Version: 1,
        resources: [{ resource: '/api/data', price: '0.01' }],
      }),
    });
    const report = await analyzeAgentReadiness(URL_UNDER_TEST, PLAIN_HTML);
    expect(report.x402.status).toBe('detected');
  });
});

describe('error isolation', () => {
  it('returns unknown (not a throw) when a probe times out', async () => {
    mockFetch.mockRejectedValue(new Error('Request timeout after 3000ms'));
    const report = await analyzeAgentReadiness(URL_UNDER_TEST, PLAIN_HTML);
    expect(report.mcpServerCard.status).toBe('unknown');
    expect(report.ucp.status).toBe('unknown');
  });

  it('nothing detected → all not_detected, count 0, bonus 0', async () => {
    routeFetch({});
    const report = await analyzeAgentReadiness(URL_UNDER_TEST, PLAIN_HTML);
    expect(report.detectedCount).toBe(0);
    expect(report.bonusPoints).toBe(0);
  });

  it('A1: a 503 on a manifest reads as unknown, not not_detected', async () => {
    routeFetch({ '/.well-known/mcp': res(503, 'Service Unavailable', 'text/plain') });
    const report = await analyzeAgentReadiness(URL_UNDER_TEST, PLAIN_HTML);
    expect(report.mcpServerCard.status).toBe('unknown');
  });
});

describe('webMCP detector (HTML-based)', () => {
  it('detects a webmcp script tag', async () => {
    routeFetch({});
    const html =
      '<html><head><script type="application/webmcp+json">{"tools":[]}</script></head></html>';
    const report = await analyzeAgentReadiness(URL_UNDER_TEST, html);
    expect(report.webmcp.status).toBe('detected');
  });

  it('detects navigator.modelContext API usage in inline scripts', async () => {
    routeFetch({});
    const html =
      '<html><body><script>navigator.modelContext.registerTool({name:"t"});</script></body></html>';
    const report = await analyzeAgentReadiness(URL_UNDER_TEST, html);
    expect(report.webmcp.status).toBe('detected');
  });

  it('does NOT trigger on article text mentioning webMCP', async () => {
    routeFetch({});
    const html =
      '<html><body><h1>What is webMCP?</h1><p>webMCP and navigator.modelContext are emerging standards.</p></body></html>';
    const report = await analyzeAgentReadiness(URL_UNDER_TEST, html);
    expect(report.webmcp.status).toBe('not_detected');
  });

  it('does NOT trigger on a code sample in a pre/code block', async () => {
    routeFetch({});
    const html =
      '<html><body><h1>Using webMCP</h1><pre><code>navigator.modelContext.registerTool({ name: "search" })</code></pre></body></html>';
    const report = await analyzeAgentReadiness(URL_UNDER_TEST, html);
    expect(report.webmcp.status).toBe('not_detected');
  });

  it.each([['text/plain'], ['text/template'], ['text/x-example'], ['application/json']])(
    'does NOT trigger on a sample held in a non-executable script[type=%s]',
    async (type) => {
      // A browser never runs these, so nothing is registered. Documentation
      // sites use them to hold a highlighted sample, and crediting the page
      // with an integration for it states something untrue.
      routeFetch({});
      const html = `<html><body><script type="${type}">navigator.modelContext.registerTool({})</script></body></html>`;
      const report = await analyzeAgentReadiness(URL_UNDER_TEST, html);
      expect(report.webmcp.status).toBe('not_detected');
    },
  );

  it('still detects the call in a module script', async () => {
    routeFetch({});
    const html =
      '<html><body><script type="module">navigator.modelContext.registerTool({name:"t"});</script></body></html>';
    const report = await analyzeAgentReadiness(URL_UNDER_TEST, html);
    expect(report.webmcp.status).toBe('detected');
  });
});

describe('NLWeb detector', () => {
  it('detects a schema.org-shaped JSON answer from POST /ask', async () => {
    routeFetch({
      '/ask': json({
        results: [{ '@type': 'Article', name: 'Hello', url: 'https://example.com/hello' }],
      }),
    });
    const report = await analyzeAgentReadiness(URL_UNDER_TEST, PLAIN_HTML);
    expect(report.nlweb.status).toBe('detected');
    // Must have been a POST with a query payload
    const askCall = mockFetch.mock.calls.find(([u]) => (u as string).includes('/ask'));
    expect(askCall?.[1]?.method).toBe('POST');
  });

  it('rejects an /ask endpoint returning HTML (human page)', async () => {
    routeFetch({ '/ask': spaHtml() });
    const report = await analyzeAgentReadiness(URL_UNDER_TEST, PLAIN_HTML);
    expect(report.nlweb.status).toBe('not_detected');
  });

  it('treats 404/405 on /ask as not_detected, not unknown', async () => {
    routeFetch({ '/ask': res(405, 'Method Not Allowed', 'text/plain') });
    const report = await analyzeAgentReadiness(URL_UNDER_TEST, PLAIN_HTML);
    expect(report.nlweb.status).toBe('not_detected');
  });
});

describe('Markdown for agents detector', () => {
  it('detects when server honors Accept: text/markdown', async () => {
    mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
      const accept = (opts?.headers as Record<string, string>)?.['Accept'] ?? '';
      if (url === URL_UNDER_TEST && accept.includes('text/markdown')) {
        return res(
          200,
          '# Hello\n\n' + 'Markdown content for agents. '.repeat(4),
          'text/markdown; charset=utf-8',
        );
      }
      return notFound();
    });
    const report = await analyzeAgentReadiness(URL_UNDER_TEST, PLAIN_HTML);
    expect(report.markdownNegotiation.status).toBe('detected');
  });

  it('not detected when server ignores Accept and returns HTML', async () => {
    mockFetch.mockImplementation(async (url: string) =>
      url === URL_UNDER_TEST ? spaHtml() : notFound(),
    );
    const report = await analyzeAgentReadiness(URL_UNDER_TEST, PLAIN_HTML);
    expect(report.markdownNegotiation.status).toBe('not_detected');
  });
});

describe('bonus math and summary', () => {
  it('caps bonusPoints at 4 with many detections', async () => {
    routeFetch({
      '/.well-known/mcp/server-card.json': json({ name: 'X', endpoint: '/mcp' }),
      '/.well-known/agent-card.json': json({ name: 'A', url: 'https://example.com/a2a' }),
      '/.well-known/skills/index.json': json({ skills: [{ name: 's', description: 'd' }] }),
      '/.well-known/ucp': json({ version: '2026-01-12', services: {} }),
      '/.well-known/x402.json': json({ x402Version: 1 }),
      '/ask': json({ results: [{ '@type': 'Thing' }] }),
    });
    const html = '<script type="application/webmcp+json">{}</script>';
    const report = await analyzeAgentReadiness(URL_UNDER_TEST, html);
    expect(report.detectedCount).toBeGreaterThanOrEqual(6);
    expect(report.bonusPoints).toBe(4);
    expect(report.summary).toContain('+4 bonus');
  });
});

const robotsFile = (body: string) =>
  new Response(body, { status: 200, headers: { 'content-type': 'text/plain' } });

describe('AI usage preferences detector', () => {
  it('detects a Content-Signal line in robots.txt', async () => {
    routeFetch({
      '/robots.txt': () => robotsFile('User-agent: *\nContent-Signal: ai-train=no\nAllow: /\n'),
    });
    const report = await analyzeAgentReadiness(URL_UNDER_TEST, PLAIN_HTML);
    expect(report.aiUsagePreferences.status).toBe('detected');
  });

  it('reports not_detected with the missing issue when there is no robots.txt', async () => {
    routeFetch({});
    const report = await analyzeAgentReadiness(URL_UNDER_TEST, PLAIN_HTML);
    expect(report.aiUsagePreferences.status).toBe('not_detected');
    const details = report.aiUsagePreferences.details as { issues: Array<{ code: string }> };
    expect(details.issues[0].code).toBe('missing');
  });

  it('adds no bonus point and does not count toward the 8 standards', async () => {
    routeFetch({ '/robots.txt': () => robotsFile('User-agent: *\nContent-Signal: ai-train=no\n') });
    const report = await analyzeAgentReadiness(URL_UNDER_TEST, PLAIN_HTML);
    expect(report.aiUsagePreferences.status).toBe('detected');
    expect(report.detectedCount).toBe(0);
    expect(report.bonusPoints).toBe(0);
  });

  it('says unknown when robots.txt cannot be fetched', async () => {
    mockFetch.mockImplementation(async (url: string) => {
      if (url.includes('/robots.txt')) throw new Error('ECONNRESET');
      return notFound();
    });
    const report = await analyzeAgentReadiness(URL_UNDER_TEST, PLAIN_HTML);
    expect(report.aiUsagePreferences.status).toBe('unknown');
  });
});
