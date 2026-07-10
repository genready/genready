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
});
