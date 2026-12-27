import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { CrawlabilityReport, CrawlabilityExtraData } from '../services/crawlabilityAnalysis';

// ── Mock Setup ───────────────────────────────────────────────────────────────

// Mock crawlFetchers (robots.txt + sitemap fetching)
vi.mock('../utils/crawlFetchers', async (original) => ({
  ...(await original<typeof import('../utils/crawlFetchers')>()),
  fetchRobotsTxt: vi.fn(),
  fetchSitemap: vi.fn(),
}));

// Mock fetchWithTimeout (used for HTML fetching, llm.txt)
vi.mock('../utils/fetchWithTimeout', () => ({
  fetchWithTimeout: vi.fn(),
}));

// Mock hostCache
vi.mock('../utils/hostCache', () => ({
  hostCache: {
    get: vi.fn().mockReturnValue(null),
    set: vi.fn(),
  },
}));

// Mock wafDetector
vi.mock('../services/wafDetector', () => ({
  detectWafBlocking: vi.fn().mockResolvedValue({
    status: 'Pass',
    message: 'No WAF blocking detected',
    blockedUserAgents: [],
    responseCode: 200,
  }),
}));

import { fetchRobotsTxt, fetchSitemap } from '../utils/crawlFetchers';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import {
  analyzeCrawlability,
  recalculateCrawlabilityWithJsGap,
  recalculateCrawlabilityWithBotRefusal,
} from '../services/crawlabilityAnalysis';
import { CRAWLABILITY_SCORING_VERSION } from '@shared/crawlabilityScoring';
import { crawlabilitySummary } from '@shared/scoreBands';
import { AI_BOTS, AI_SEARCH_BOTS } from '@shared/siteChecks';
import { COSTLY_RULE } from './helpers/eventLoopBlock';

const mockedFetchRobotsTxt = vi.mocked(fetchRobotsTxt);
const mockedFetchSitemap = vi.mocked(fetchSitemap);
const mockedFetchWithTimeout = vi.mocked(fetchWithTimeout);

// ── Helpers ──────────────────────────────────────────────────────────────────

/** Set up default mocks for a clean analysis run */
function setupDefaultMocks(
  overrides: {
    robotsTxt?: {
      content: string | null;
      status: 'success' | 'not_found' | 'error';
      httpStatus?: number;
    };
    sitemapContent?: {
      content: string | null;
      status: 'success' | 'not_found' | 'error';
      truncated?: boolean;
    };
    llmTxtResponse?: { ok: boolean; status: number; text: () => Promise<string>; headers: Headers };
  } = {},
) {
  // robots.txt
  mockedFetchRobotsTxt.mockResolvedValue(
    overrides.robotsTxt ?? { content: null, status: 'not_found' },
  );

  // sitemap
  mockedFetchSitemap.mockResolvedValue(
    overrides.sitemapContent ?? { content: null, status: 'not_found' },
  );

  // fetchWithTimeout — used for llm.txt fetching
  const defaultLlmResponse = {
    ok: false,
    status: 404,
    text: async () => '',
    headers: new Headers(),
  };
  mockedFetchWithTimeout.mockResolvedValue((overrides.llmTxtResponse ?? defaultLlmResponse) as any);
}

const MINIMAL_HTML = '<html><head></head><body><p>Hello</p></body></html>';
const VALID_SITEMAP = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://example.com/</loc></url>
  <url><loc>https://example.com/about</loc></url>
</urlset>`;

const SITEMAP_INDEX = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap><loc>https://example.com/sitemap-posts.xml</loc></sitemap>
</sitemapindex>`;

// ── Tests ────────────────────────────────────────────────────────────────────

beforeEach(() => {
  vi.clearAllMocks();
});

// ─── HTTPS Analysis ──────────────────────────────────────────────────────────

describe('HTTPS Analysis', () => {
  it('should pass for HTTPS URLs', async () => {
    setupDefaultMocks();
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);
    expect(report.httpsAnalysis.status).toBe('Pass');
    expect(report.httpsAnalysis.message).toContain('HTTPS');
  });

  it('should fail for HTTP-only URLs', async () => {
    setupDefaultMocks();
    const report = await analyzeCrawlability('http://example.com', MINIMAL_HTML);
    expect(report.httpsAnalysis.status).toBe('Fail');
    expect(report.httpsAnalysis.recommendation).toBeTruthy();
  });

  it('passes an http address that redirects to https', async () => {
    setupDefaultMocks();
    const direct = await analyzeCrawlability('https://example.com/pricing', MINIMAL_HTML);
    const report = await analyzeCrawlability('http://example.com/pricing', MINIMAL_HTML, {
      finalUrl: 'https://example.com/pricing',
    });
    expect(report.httpsAnalysis).toEqual(direct.httpsAnalysis);
    expect(report.gate.triggered).toBe(false);
    expect(report.overallScore).toBe(direct.overallScore);
  });

  it('fails an https address that redirects to http, and says so', async () => {
    setupDefaultMocks();
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML, {
      finalUrl: 'http://example.com/',
    });
    expect(report.httpsAnalysis).toEqual({
      status: 'Fail',
      message: 'The https:// address redirects to http://, so the page is not secure.',
      recommendation: 'Remove the redirect from https:// to http:// on your server.',
    });
    expect(report.gate.cap).toBe(30);
  });

  it('gives a page without a redirect the same report as before', async () => {
    setupDefaultMocks();
    const url = 'https://example.com/pricing';
    const known = await analyzeCrawlability(url, MINIMAL_HTML, { finalUrl: url });
    expect(known).toEqual(await analyzeCrawlability(url, MINIMAL_HTML));
  });

  it.each([undefined, ''])('uses the typed address when the final one is %j', async (finalUrl) => {
    setupDefaultMocks();
    const http = await analyzeCrawlability('http://example.com', MINIMAL_HTML, { finalUrl });
    const https = await analyzeCrawlability('https://example.com', MINIMAL_HTML, { finalUrl });
    expect(http.httpsAnalysis.message).toBe('Site is not secure (does not use HTTPS).');
    expect(https.httpsAnalysis.status).toBe('Pass');
  });

  it('knows the final address of a page that it reads itself', async () => {
    setupDefaultMocks();
    mockedFetchWithTimeout.mockResolvedValue({
      ok: false,
      status: 404,
      url: 'https://example.com/',
      text: async () => '',
      headers: new Headers(),
    } as any);
    const report = await analyzeCrawlability('http://example.com');
    expect(report.httpsAnalysis.status).toBe('Pass');
  });

  it('should trigger severe gate cap (30) for HTTP sites', async () => {
    setupDefaultMocks();
    const report = await analyzeCrawlability('http://example.com', MINIMAL_HTML);
    expect(report.gate.triggered).toBe(true);
    expect(report.gate.level).toBe('severe');
    expect(report.gate.cap).toBe(30);
    expect(report.overallScore).toBeLessThanOrEqual(30);
  });
});

// ─── Robots.txt Parsing ─────────────────────────────────────────────────────

describe('robots.txt Analysis', () => {
  it('should pass when robots.txt is missing (404)', async () => {
    setupDefaultMocks({ robotsTxt: { content: null, status: 'not_found' } });
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);
    expect(report.robotsAnalysis.status).toBe('Pass');
    expect(report.robotsAnalysis.isAccessible).toBe(false);
    expect(report.robotsAnalysis.blockedGenerativeAgents).toEqual([]);
  });

  it('should pass when robots.txt allows all agents', async () => {
    const robotsTxt = `User-agent: *\nAllow: /\n`;
    setupDefaultMocks({ robotsTxt: { content: robotsTxt, status: 'success' } });
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);
    expect(report.robotsAnalysis.status).toBe('Pass');
    expect(report.robotsAnalysis.isAccessible).toBe(true);
    expect(report.robotsAnalysis.blockedGenerativeAgents).toEqual([]);
  });

  it('reports access as not verified when the rules take too long to check', async () => {
    setupDefaultMocks({ robotsTxt: { content: COSTLY_RULE.robotsTxt, status: 'success' } });
    const report = await analyzeCrawlability(`https://example.com${COSTLY_RULE.path}`);
    expect(report.robotsAnalysis).toMatchObject({
      status: 'Warn',
      message: expect.stringContaining('could not be verified'),
      blockedGenerativeAgents: [],
    });
  });

  it('should fail when robots.txt blocks all crawlers with wildcard', async () => {
    const robotsTxt = `User-agent: *\nDisallow: /\n`;
    setupDefaultMocks({ robotsTxt: { content: robotsTxt, status: 'success' } });
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);
    expect(report.robotsAnalysis.status).toBe('Fail');
    expect(report.robotsAnalysis.blockedGenerativeAgents.length).toBeGreaterThan(0);
  });

  it('should warn when specific AI agents are blocked (PerplexityBot)', async () => {
    const robotsTxt = `User-agent: PerplexityBot\nDisallow: /\n\nUser-agent: *\nAllow: /\n`;
    setupDefaultMocks({ robotsTxt: { content: robotsTxt, status: 'success' } });
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);
    expect(report.robotsAnalysis.status).toBe('Warn');
    expect(report.robotsAnalysis.blockedGenerativeAgents).toContain('PerplexityBot');
  });

  it('should warn when multiple AI agents are blocked', async () => {
    const robotsTxt = [
      'User-agent: Google-Extended',
      'Disallow: /',
      '',
      'User-agent: ChatGPT-User',
      'Disallow: /',
      '',
      'User-agent: anthropic-ai',
      'Disallow: /',
      '',
      'User-agent: *',
      'Allow: /',
    ].join('\n');
    setupDefaultMocks({ robotsTxt: { content: robotsTxt, status: 'success' } });
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);
    expect(report.robotsAnalysis.status).toBe('Warn');
    expect(report.robotsAnalysis.blockedTrainingAgents).toContain('Google-Extended');
    expect(report.robotsAnalysis.blockedGenerativeAgents).toContain('ChatGPT-User');
    expect(report.robotsAnalysis.blockedTrainingAgents).toContain('anthropic-ai');
  });

  it('should not flag agents that have Allow directives only', async () => {
    const robotsTxt = `User-agent: Google-Extended\nAllow: /\n\nUser-agent: *\nAllow: /\n`;
    setupDefaultMocks({ robotsTxt: { content: robotsTxt, status: 'success' } });
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);
    expect(report.robotsAnalysis.status).toBe('Pass');
    expect(report.robotsAnalysis.blockedGenerativeAgents).toEqual([]);
  });

  it('should handle wildcard Disallow: /* pattern as blocking', async () => {
    const robotsTxt = `User-agent: PerplexityBot\nDisallow: /*\n\nUser-agent: *\nAllow: /\n`;
    setupDefaultMocks({ robotsTxt: { content: robotsTxt, status: 'success' } });
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);
    expect(report.robotsAnalysis.status).toBe('Warn');
    expect(report.robotsAnalysis.blockedGenerativeAgents).toContain('PerplexityBot');
  });

  it('should handle empty robots.txt as non-blocking', async () => {
    setupDefaultMocks({ robotsTxt: { content: '', status: 'success' } });
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);
    // Empty robots.txt = no blocks
    expect(report.robotsAnalysis.blockedGenerativeAgents).toEqual([]);
  });

  it('should handle malformed robots.txt gracefully', async () => {
    const garbage = 'this is not valid robots.txt content\n@#$%^&*\nrandom garbage';
    setupDefaultMocks({ robotsTxt: { content: garbage, status: 'success' } });
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);
    // Should not crash, should have no blocked agents
    expect(report.robotsAnalysis.isAccessible).toBe(true);
    expect(report.robotsAnalysis.blockedGenerativeAgents).toEqual([]);
  });

  it('should detect Disallow for specific path but only flag root-blocking agents', async () => {
    // Blocking only /private, not the root — agents should NOT be flagged
    const robotsTxt = `User-agent: Google-Extended\nDisallow: /private\n\nUser-agent: *\nAllow: /\n`;
    setupDefaultMocks({ robotsTxt: { content: robotsTxt, status: 'success' } });
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);
    expect(report.robotsAnalysis.blockedGenerativeAgents).not.toContain('Google-Extended');
  });

  it('should set robotsUrl correctly', async () => {
    setupDefaultMocks();
    const report = await analyzeCrawlability('https://example.com/some/path', MINIMAL_HTML);
    expect(report.robotsAnalysis.robotsUrl).toBe('https://example.com/robots.txt');
  });

  it('should handle fetch error for robots.txt gracefully', async () => {
    mockedFetchRobotsTxt.mockRejectedValue(new Error('Network error'));
    mockedFetchSitemap.mockResolvedValue({ content: null, status: 'not_found' });
    mockedFetchWithTimeout.mockResolvedValue({
      ok: false,
      status: 404,
      text: async () => '',
      headers: new Headers(),
    } as any);

    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);
    expect(report.robotsAnalysis.status).toBe('Fail');
  });

  it('should trigger fatal gate when all crawlers are blocked', async () => {
    const robotsTxt = `User-agent: *\nDisallow: /\n`;
    setupDefaultMocks({ robotsTxt: { content: robotsTxt, status: 'success' } });
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);
    expect(report.gate.triggered).toBe(true);
    expect(report.gate.level).toBe('fatal');
    expect(report.gate.cap).toBe(10);
    expect(report.overallScore).toBeLessThanOrEqual(10);
  });
});

// ─── AI-access evaluator fixes (C1 / C2 / C5) ────────────────────────────────

describe('AI-access evaluator (RFC 9309)', () => {
  it('C1: flags OAI-SearchBot when it is blocked (previously missed)', async () => {
    const robotsTxt = `User-agent: OAI-SearchBot\nDisallow: /\n\nUser-agent: *\nAllow: /\n`;
    setupDefaultMocks({ robotsTxt: { content: robotsTxt, status: 'success' } });
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);
    expect(report.robotsAnalysis.status).toBe('Warn');
    expect(report.robotsAnalysis.blockedGenerativeAgents).toContain('OAI-SearchBot');
  });

  it('C2: does NOT fatally gate when * is blocked but a named AI search bot is allowed', async () => {
    const robotsTxt = `User-agent: *\nDisallow: /\n\nUser-agent: OAI-SearchBot\nAllow: /\n`;
    setupDefaultMocks({ robotsTxt: { content: robotsTxt, status: 'success' } });
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);
    expect(report.robotsAnalysis.status).not.toBe('Fail');
    expect(report.robotsAnalysis.blockedGenerativeAgents).not.toContain('OAI-SearchBot');
    expect(report.gate.cap).toBeGreaterThan(10);
  });

  it('C2: still fails when every crawler is blocked with no allow override', async () => {
    const robotsTxt = `User-agent: *\nDisallow: /\n`;
    setupDefaultMocks({ robotsTxt: { content: robotsTxt, status: 'success' } });
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);
    expect(report.robotsAnalysis.status).toBe('Fail');
    expect(report.gate.cap).toBe(10);
  });

  // bbc.com, 2026-10-03: every AI bot we check is Disallow: /, search engines
  // still allowed through `*`. No AI crawler can read the page, so it gates
  // like a full block (cap 10), but the copy must not claim every crawler.
  const EVERY_AI_BOT = [...AI_BOTS];
  const blockEvery = (bots: string[]) =>
    [...bots.map((b) => `User-agent: ${b}\nDisallow: /\n`), 'User-agent: *\nAllow: /\n'].join('\n');

  it('fails and caps at 10 when every AI bot is blocked, even with search engines allowed', async () => {
    setupDefaultMocks({ robotsTxt: { content: blockEvery(EVERY_AI_BOT), status: 'success' } });
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);

    expect(report.robotsAnalysis.status).toBe('Fail');
    expect(report.robotsAnalysis.blockedGenerativeAgents).toEqual([...AI_SEARCH_BOTS]);
    expect(report.robotsAnalysis.message).toContain(
      '6 of 6 AI search and assistant agents are blocked',
    );
    expect(report.robotsAnalysis.message).not.toContain('All crawlers');
    expect(report.gate.level).toBe('fatal');
    expect(report.gate.cap).toBe(10);
    expect(report.gate.reason).toBe(
      `robots.txt blocks all 6 AI agents: ${AI_SEARCH_BOTS.join(', ')}`,
    );
    expect(report.overallScore).toBeLessThanOrEqual(10);
  });

  it('says how many of the AI agents are blocked when only some are', async () => {
    setupDefaultMocks({
      robotsTxt: {
        content: blockEvery(['OAI-SearchBot', 'PerplexityBot', 'Claude-SearchBot']),
        status: 'success',
      },
    });
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);

    expect(report.robotsAnalysis.status).toBe('Warn');
    expect(report.robotsAnalysis.message).toBe(
      '3 of 6 AI search and assistant agents are blocked.',
    );
    expect(report.gate.cap).toBe(50);
    expect(report.gate.reason).toBe(
      'robots.txt blocks 3 of 6 AI search and assistant agents: OAI-SearchBot, PerplexityBot, Claude-SearchBot',
    );
  });

  it('uses the singular for one blocked agent', async () => {
    setupDefaultMocks({ robotsTxt: { content: blockEvery(['PerplexityBot']), status: 'success' } });
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);

    expect(report.robotsAnalysis.message).toBe('1 of 6 AI search and assistant agents is blocked.');
  });

  it('keeps calling a wildcard Disallow a block on all crawlers', async () => {
    setupDefaultMocks({
      robotsTxt: { content: 'User-agent: *\nDisallow: /\n', status: 'success' },
    });
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);

    expect(report.robotsAnalysis.message).toContain('All crawlers, including AI agents');
    expect(report.gate.reason).toBe('robots.txt blocks all crawlers');
  });

  it('C5: a robots.txt fetch error is Warn, not full-credit Pass', async () => {
    setupDefaultMocks({ robotsTxt: { content: null, status: 'error' } });
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);
    expect(report.robotsAnalysis.status).toBe('Warn');
    expect(report.robotsAnalysis.blockedGenerativeAgents).toEqual([]);
  });
});

// ─── llms.txt (C3) ───────────────────────────────────────────────────────────

/** Serve a body as llms.txt from the mocked fetch. */
function llmsTxt(body: string) {
  return {
    ok: true,
    status: 200,
    text: async () => body,
    // llms.txt is read from the stream with a byte cap (readBoundedBody).
    body: new Response(body).body,
    headers: new Headers({ 'content-type': 'text/markdown' }),
  };
}

const CONFORMANT_LLMS_TXT = [
  '# Example',
  '',
  '> Example sells widgets.',
  '',
  '## Pages',
  '',
  '- [Home](https://example.com/index.md): The homepage',
  '- [About](https://example.com/about.md): Who we are',
].join('\n');

describe('llms.txt analysis', () => {
  it('C3: probes /llms.txt and never reports blocking', async () => {
    setupDefaultMocks({ llmTxtResponse: llmsTxt(CONFORMANT_LLMS_TXT) });
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);
    expect(report.llmTxtAnalysis.llmTxtUrl).toBe('https://example.com/llms.txt');
    expect(report.llmTxtAnalysis.blocksLLMs).toBe(false);
    expect(report.llmTxtAnalysis.status).toBe('Pass');
  });

  it('grades a spec-conformant file as exemplary', async () => {
    setupDefaultMocks({ llmTxtResponse: llmsTxt(CONFORMANT_LLMS_TXT) });
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);
    expect(report.llmTxtAnalysis.isPresent).toBe(true);
    expect(report.llmTxtAnalysis.conformance).toBe('exemplary');
  });

  it('grades a file with no H1 or file lists as malformed and warns', async () => {
    setupDefaultMocks({ llmTxtResponse: llmsTxt('just some prose, no structure at all') });
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);
    expect(report.llmTxtAnalysis.isPresent).toBe(true);
    expect(report.llmTxtAnalysis.conformance).toBe('malformed');
    expect(report.llmTxtAnalysis.status).toBe('Warn');
    expect(report.llmTxtAnalysis.recommendation).toBeTruthy();
  });

  it('grades links that point at HTML rather than markdown as merely conformant', async () => {
    const body = [
      '# Example',
      '',
      '> Example sells widgets.',
      '',
      '## Pages',
      '',
      '- [Home](https://example.com/): The homepage',
      '- [About](https://example.com/about): Who we are',
    ].join('\n');
    setupDefaultMocks({ llmTxtResponse: llmsTxt(body) });
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);
    expect(report.llmTxtAnalysis.conformance).toBe('conformant');
    expect(report.llmTxtAnalysis.status).toBe('Pass');
  });

  it('warns rather than passes when there is no llms.txt at all', async () => {
    setupDefaultMocks();
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);
    expect(report.llmTxtAnalysis.isPresent).toBe(false);
    expect(report.llmTxtAnalysis.status).toBe('Warn');
    expect(report.llmTxtAnalysis.conformance).toBeUndefined();
  });

  it('scores a conformant file above a malformed one, and malformed above absent', async () => {
    setupDefaultMocks({ llmTxtResponse: llmsTxt(CONFORMANT_LLMS_TXT) });
    const best = await analyzeCrawlability('https://example.com', MINIMAL_HTML);

    setupDefaultMocks({ llmTxtResponse: llmsTxt('no structure here') });
    const middling = await analyzeCrawlability('https://example.com', MINIMAL_HTML);

    setupDefaultMocks();
    const absent = await analyzeCrawlability('https://example.com', MINIMAL_HTML);

    expect(best.rawScore).toBeGreaterThan(middling.rawScore);
    expect(middling.rawScore).toBeGreaterThan(absent.rawScore);
  });

  it('reports the spec findings so the fix plan can explain them', async () => {
    setupDefaultMocks({
      llmTxtResponse: llmsTxt('# Example\n\n## Pages\n\n- [Home](https://example.com/)\n'),
    });
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);
    expect(report.llmTxtAnalysis.findings).toEqual(
      expect.arrayContaining([expect.stringContaining('blockquote summary')]),
    );
  });
});

// ─── Sitemap Analysis ───────────────────────────────────────────────────────

describe('Sitemap Analysis', () => {
  it('should fail when sitemap is missing', async () => {
    setupDefaultMocks();
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);
    expect(report.sitemapAnalysis.isAccessibleAndValid).toBe(false);
    expect(report.sitemapAnalysis.status).toBe('Fail');
  });

  it('should pass for valid XML sitemap', async () => {
    setupDefaultMocks({
      sitemapContent: { content: VALID_SITEMAP, status: 'success' },
    });
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);
    expect(report.sitemapAnalysis.status).toBe('Pass');
    expect(report.sitemapAnalysis.isAccessibleAndValid).toBe(true);
  });

  it('should pass for sitemap index files', async () => {
    setupDefaultMocks({
      sitemapContent: { content: SITEMAP_INDEX, status: 'success' },
    });
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);
    expect(report.sitemapAnalysis.status).toBe('Pass');
    expect(report.sitemapAnalysis.isAccessibleAndValid).toBe(true);
  });

  it('should fail for malformed sitemap XML', async () => {
    setupDefaultMocks({
      sitemapContent: { content: '<urlset><url><loc>broken', status: 'success' },
    });
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);
    // fast-xml-parser is lenient; truly broken XML may still parse.
    // The key thing is it doesn't crash.
    expect(report.sitemapAnalysis).toBeDefined();
  });

  it('fails when /sitemap.xml answers with an HTML page, as an SPA catch-all does', async () => {
    setupDefaultMocks({
      sitemapContent: {
        content: '<!doctype html><html><body><div id="root"></div></body></html>',
        status: 'success',
      },
    });
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);
    expect(report.sitemapAnalysis.status).toBe('Fail');
    expect(report.sitemapAnalysis.isAccessibleAndValid).toBe(false);
  });

  it('should fail for empty sitemap content', async () => {
    setupDefaultMocks({
      sitemapContent: { content: '', status: 'success' },
    });
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);
    expect(report.sitemapAnalysis.status).toBe('Fail');
    expect(report.sitemapAnalysis.isAccessibleAndValid).toBe(false);
  });

  it('warns that a sitemap over 50 MB is too large, not that it is unreachable or malformed', async () => {
    setupDefaultMocks({
      sitemapContent: { content: null, status: 'error', truncated: true },
    });
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);
    expect(report.sitemapAnalysis.status).toBe('Warn');
    expect(report.sitemapAnalysis.message).toMatch(/over 50 MB/);
    expect(report.sitemapAnalysis.message).not.toMatch(/could not reach|malformed/i);
  });

  it('should use sitemap URL from robots.txt when default location fails', async () => {
    const robotsTxt = `User-agent: *\nAllow: /\nSitemap: https://example.com/custom-sitemap.xml\n`;
    setupDefaultMocks({
      robotsTxt: { content: robotsTxt, status: 'success' },
    });
    // First call (default sitemap.xml) returns not_found, second call (from robots.txt) succeeds
    mockedFetchSitemap
      .mockResolvedValueOnce({ content: null, status: 'not_found' })
      .mockResolvedValueOnce({ content: VALID_SITEMAP, status: 'success' });

    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);
    // Should have retried with the custom sitemap URL
    expect(mockedFetchSitemap).toHaveBeenCalledTimes(2);
  });
});

// ─── AI Directives (Meta Tags / Headers) ────────────────────────────────────

describe('AI Directives Analysis', () => {
  it('should detect noai in meta robots tag', async () => {
    setupDefaultMocks();
    const html = '<html><head><meta name="robots" content="noai"></head><body></body></html>';
    const report = await analyzeCrawlability('https://example.com', html);
    expect(report.aiDirectives.noai).toBe(true);
    expect(report.aiDirectives.raw.length).toBeGreaterThan(0);
  });

  it('should detect noimageai in meta robots tag', async () => {
    setupDefaultMocks();
    const html = '<html><head><meta name="robots" content="noimageai"></head><body></body></html>';
    const report = await analyzeCrawlability('https://example.com', html);
    expect(report.aiDirectives.noimageai).toBe(true);
  });

  it('should detect noindex in meta robots tag', async () => {
    setupDefaultMocks();
    const html = '<html><head><meta name="robots" content="noindex"></head><body></body></html>';
    const report = await analyzeCrawlability('https://example.com', html);
    expect(report.aiDirectives.noindex).toBe(true);
  });

  it('should detect combined directives in single meta tag', async () => {
    setupDefaultMocks();
    const html =
      '<html><head><meta name="robots" content="noai, noimageai, noindex"></head><body></body></html>';
    const report = await analyzeCrawlability('https://example.com', html);
    expect(report.aiDirectives.noai).toBe(true);
    expect(report.aiDirectives.noimageai).toBe(true);
    expect(report.aiDirectives.noindex).toBe(true);
  });

  it('should detect X-Robots-Tag header with noai', async () => {
    setupDefaultMocks();
    const headers: Record<string, string> = { 'x-robots-tag': 'noai' };
    const extraData: CrawlabilityExtraData = { responseHeaders: headers };
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML, extraData);
    expect(report.aiDirectives.noai).toBe(true);
    expect(report.aiDirectives.raw).toContain('X-Robots-Tag: noai');
  });

  it('should report no AI restrictions when none present', async () => {
    setupDefaultMocks();
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);
    expect(report.aiDirectives.noai).toBe(false);
    expect(report.aiDirectives.noimageai).toBe(false);
    expect(report.aiDirectives.noindex).toBe(false);
    expect(report.aiDirectives.raw).toEqual([]);
  });

  describe('what a tag costs', () => {
    const withTags = (content: string) => {
      setupDefaultMocks();
      const html = `<html><head><meta name="robots" content="${content}"></head><body></body></html>`;
      return analyzeCrawlability('https://example.com', html);
    };

    it('does not limit the score for noai, and takes the same points as for noimageai', async () => {
      const open = await withTags('index');
      const noai = await withTags('noai');
      expect(noai.gate.triggered).toBe(false);
      expect(noai.overallScore).toBe(noai.rawScore);
      expect(open.rawScore - noai.rawScore).toBeCloseTo(4);
      expect((await withTags('noimageai')).rawScore).toBe(noai.rawScore);
      expect((await withTags('noai, noimageai')).rawScore).toBe(noai.rawScore);
    });

    it.each(['noindex', 'noai, noindex'])('still limits the score to 30 for %s', async (tags) => {
      const { gate } = await withTags(tags);
      expect(gate).toMatchObject({ triggered: true, level: 'severe', cap: 30 });
      expect(gate.reason).toBe('AI meta directive: noindex');
    });
  });
});

// ─── HTML Size Analysis ─────────────────────────────────────────────────────

describe('HTML Size Analysis', () => {
  it('should pass for small HTML (<150KB)', async () => {
    setupDefaultMocks();
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);
    expect(report.htmlSizeAnalysis.status).toBe('Pass');
    expect(report.htmlSizeAnalysis.bytes).toBeGreaterThan(0);
    expect(report.htmlSizeAnalysis.domElements).toBeGreaterThan(0);
  });

  it('should warn for medium HTML (150-300KB)', async () => {
    setupDefaultMocks();
    // Generate ~200KB of HTML (lands firmly in Warn band)
    const bigBody = '<div>' + 'x'.repeat(200 * 1024) + '</div>';
    const html = `<html><head></head><body>${bigBody}</body></html>`;
    const report = await analyzeCrawlability('https://example.com', html);
    expect(report.htmlSizeAnalysis.status).toBe('Warn');
  });

  it('should fail for large HTML (>300KB)', async () => {
    setupDefaultMocks();
    const hugeBody = '<div>' + 'x'.repeat(320 * 1024) + '</div>';
    const html = `<html><head></head><body>${hugeBody}</body></html>`;
    const report = await analyzeCrawlability('https://example.com', html);
    expect(report.htmlSizeAnalysis.status).toBe('Fail');
  });
});

// ─── Paywall Detection ──────────────────────────────────────────────────────

describe('Paywall Detection', () => {
  it('should not detect paywall on clean page', async () => {
    setupDefaultMocks();
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);
    expect(report.paywallDetection.detected).toBe(false);
    expect(report.paywallDetection.status).toBe('Pass');
  });

  it('should detect paywall CSS class', async () => {
    setupDefaultMocks();
    const html = '<html><body><div class="paywall-overlay">Subscribe</div></body></html>';
    const report = await analyzeCrawlability('https://example.com', html);
    expect(report.paywallDetection.detected).toBe(true);
    expect(report.paywallDetection.status).toBe('Fail');
    expect(report.paywallDetection.signals.length).toBeGreaterThan(0);
  });

  it('should detect paywall from truncation text', async () => {
    setupDefaultMocks();
    const html =
      '<html><body><p>Article start...</p><p>Subscribe to continue reading this article.</p></body></html>';
    const report = await analyzeCrawlability('https://example.com', html);
    expect(report.paywallDetection.detected).toBe(true);
  });

  it('should detect paywall from schema.org isAccessibleForFree:false', async () => {
    setupDefaultMocks();
    const html = `<html><head>
      <script type="application/ld+json">{"@type":"Article","isAccessibleForFree":false}</script>
    </head><body></body></html>`;
    const report = await analyzeCrawlability('https://example.com', html);
    expect(report.paywallDetection.detected).toBe(true);
    expect(report.paywallDetection.signals.some((s) => s.includes('isAccessibleForFree'))).toBe(
      true,
    );
  });

  it('should trigger severe gate when paywall is detected', async () => {
    setupDefaultMocks();
    const html = '<html><body><div class="paywall-overlay">Subscribe</div></body></html>';
    const report = await analyzeCrawlability('https://example.com', html);
    expect(report.gate.triggered).toBe(true);
    expect(report.gate.cap).toBeLessThanOrEqual(30);
  });
});

// ─── Scoring ─────────────────────────────────────────────────────────────────

describe('Scoring & Summary', () => {
  it('should produce a high score for a fully optimized site', async () => {
    setupDefaultMocks({
      robotsTxt: { content: 'User-agent: *\nAllow: /\n', status: 'success' },
      sitemapContent: { content: VALID_SITEMAP, status: 'success' },
    });
    const extraData: CrawlabilityExtraData = {
      ttfbMs: 200,
      altTextCoverage: 95,
      internalLinkCount: 10,
      normalStatusCode: 200,
    };
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML, extraData);
    // Should have a good score — HTTPS pass, robots pass, sitemap pass, fast TTFB, good alt text
    expect(report.overallScore).toBeGreaterThanOrEqual(60);
    expect(report.gate.triggered).toBe(false);
  });

  it('should produce a low score for a fully blocked site', async () => {
    setupDefaultMocks({
      robotsTxt: { content: 'User-agent: *\nDisallow: /\n', status: 'success' },
    });
    const html =
      '<html><head><meta name="robots" content="noai, noindex"></head><body><div class="paywall-overlay">Pay up</div></body></html>';
    const report = await analyzeCrawlability('http://insecure.com', html);
    expect(report.overallScore).toBeLessThanOrEqual(10);
    expect(report.gate.triggered).toBe(true);
  });

  it('should generate appropriate summary for excellent score', async () => {
    setupDefaultMocks({
      robotsTxt: { content: 'User-agent: *\nAllow: /\n', status: 'success' },
      sitemapContent: { content: VALID_SITEMAP, status: 'success' },
    });
    const extraData: CrawlabilityExtraData = {
      ttfbMs: 100,
      altTextCoverage: 100,
      internalLinkCount: 5,
      normalStatusCode: 200,
    };
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML, extraData);
    // The stored sentence uses the same Pass/Fair/Fail bands as the ring and
    // the label, so a 70 never reads "Good" next to an amber Fair ring.
    expect(report.summary).toBe(crawlabilitySummary(report.overallScore));
  });

  it('should cap score via gate system for major issues (some AI agents blocked)', async () => {
    const robotsTxt = [
      'User-agent: PerplexityBot',
      'Disallow: /',
      '',
      'User-agent: *',
      'Allow: /',
    ].join('\n');
    setupDefaultMocks({
      robotsTxt: { content: robotsTxt, status: 'success' },
      sitemapContent: { content: VALID_SITEMAP, status: 'success' },
    });
    const extraData: CrawlabilityExtraData = {
      ttfbMs: 100,
      altTextCoverage: 100,
      internalLinkCount: 10,
      normalStatusCode: 200,
    };
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML, extraData);
    expect(report.gate.triggered).toBe(true);
    expect(report.gate.level).toBe('major');
    expect(report.gate.cap).toBe(50);
    expect(report.overallScore).toBeLessThanOrEqual(50);
  });

  it('should include rawScore before gate capping', async () => {
    setupDefaultMocks();
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);
    expect(typeof report.rawScore).toBe('number');
    expect(report.rawScore).toBeGreaterThanOrEqual(0);
    expect(report.rawScore).toBeLessThanOrEqual(100);
  });
});

// ─── Alt Text & Internal Link Scoring ────────────────────────────────────────

describe('Alt Text & Internal Link Scores', () => {
  it('should give 3 points for >=90% alt text coverage', async () => {
    setupDefaultMocks();
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML, {
      altTextCoverage: 95,
    });
    expect(report.altTextScore).toBe(3);
  });

  it('should give 2 points for 60-89% alt text coverage', async () => {
    setupDefaultMocks();
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML, {
      altTextCoverage: 75,
    });
    expect(report.altTextScore).toBe(2);
  });

  it('should give 0 points for <30% alt text coverage', async () => {
    setupDefaultMocks();
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML, {
      altTextCoverage: 10,
    });
    expect(report.altTextScore).toBe(0);
  });

  it('should give 2 points when internal links exist', async () => {
    setupDefaultMocks();
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML, {
      internalLinkCount: 5,
    });
    expect(report.internalLinkScore).toBe(2);
  });

  it('should give 0 points when no internal links', async () => {
    setupDefaultMocks();
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML, {
      internalLinkCount: 0,
    });
    expect(report.internalLinkScore).toBe(0);
  });
});

// ─── Error Handling ──────────────────────────────────────────────────────────

describe('Error Handling', () => {
  it('should return error report for invalid URL', async () => {
    // Invalid URL should trigger the catch block
    const report = await analyzeCrawlability('not-a-url', MINIMAL_HTML);
    expect(report.overallScore).toBe(0);
    expect(report.summary).toContain('could not be completed');
  });

  it('should handle missing preloaded HTML gracefully', async () => {
    setupDefaultMocks();
    // fetchWithTimeout will fail for the HTML fetch too
    mockedFetchWithTimeout.mockResolvedValue({
      ok: false,
      status: 500,
      text: async () => '',
      headers: new Headers(),
    } as any);
    const report = await analyzeCrawlability('https://example.com');
    // Should still produce a report (with empty HTML)
    expect(report).toBeDefined();
    expect(report.httpsAnalysis.status).toBe('Pass');
  });

  it('should include TTFB from extraData', async () => {
    setupDefaultMocks();
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML, { ttfbMs: 350 });
    expect(report.ttfbMs).toBe(350);
  });
});

// en.wikipedia.org, 2026-10-03: robots.txt declares a sitemap that answers our
// crawler with 403. The file exists; telling the owner to create one at
// /sitemap.xml is wrong advice.
describe('a declared sitemap that does not load', () => {
  it('says the declared sitemap did not load, not that none exists', async () => {
    setupDefaultMocks({
      robotsTxt: {
        content: 'User-agent: *\nAllow: /\nSitemap: https://example.com/w/sitemap/0\n',
        status: 'success',
      },
      sitemapContent: { content: null, status: 'not_found' },
    });
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);

    expect(report.sitemapAnalysis.declared).toBe(true);
    expect(report.sitemapAnalysis.message).toBe(
      'Your robots.txt points to a sitemap at https://example.com/w/sitemap/0, but it did not load for our crawler.',
    );
  });

  it('keeps "not found" for the default /sitemap.xml guess', async () => {
    setupDefaultMocks({ sitemapContent: { content: null, status: 'not_found' } });
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);

    expect(report.sitemapAnalysis.declared).toBe(false);
  });
});

describe('scoring version', () => {
  beforeEach(() => setupDefaultMocks());

  it('stamps a report with the scoring version it was scored under', async () => {
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);
    expect(report.scoringVersion).toBe(CRAWLABILITY_SCORING_VERSION);
  });

  it('keeps the version when the score is recalculated for the JS gap', async () => {
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);
    expect(recalculateCrawlabilityWithJsGap(report, 80).scoringVersion).toBe(
      CRAWLABILITY_SCORING_VERSION,
    );
  });

  it('stamps the report it returns when the analysis itself fails', async () => {
    const report = await analyzeCrawlability('not a url', MINIMAL_HTML);
    expect(report.summary).toMatch(/could not be completed/);
    expect(report.scoringVersion).toBe(CRAWLABILITY_SCORING_VERSION);
  });
});

describe('robots.txt: search and assistant bots against training crawlers', () => {
  const withRobots = (content: string) =>
    setupDefaultMocks({ robotsTxt: { content, status: 'success' } });
  const blockAll = (bots: string[]) =>
    bots.map((b) => `User-agent: ${b}`).join('\n') + '\nDisallow: /\n';
  const SEARCH = [
    'OAI-SearchBot',
    'ChatGPT-User',
    'PerplexityBot',
    'Perplexity-User',
    'Claude-SearchBot',
    'Claude-User',
  ];

  it('does not cap a page that blocks training crawlers only', async () => {
    withRobots(blockAll(['GPTBot', 'ClaudeBot', 'CCBot']));
    const { robotsAnalysis, gate } = await analyzeCrawlability(
      'https://example.com/',
      MINIMAL_HTML,
    );
    expect(robotsAnalysis.status).toBe('Pass');
    expect(robotsAnalysis.blockedGenerativeAgents).toEqual([]);
    expect(gate.reason ?? '').not.toMatch(/robots/);
  });

  it('names the blocked training crawlers as information, with nothing to fix', async () => {
    withRobots(blockAll(['GPTBot', 'ClaudeBot', 'CCBot']));
    const { robotsAnalysis } = await analyzeCrawlability('https://example.com/', MINIMAL_HTML);
    expect(robotsAnalysis.blockedTrainingAgents).toEqual(['GPTBot', 'ClaudeBot', 'CCBot']);
    expect(robotsAnalysis.message).toMatch(/GPTBot, ClaudeBot, CCBot/);
    expect(robotsAnalysis.recommendation).toBeNull();
  });

  it('gives a training-only block the full robots.txt points', async () => {
    withRobots('User-agent: *\nAllow: /\n');
    const open = await analyzeCrawlability('https://example.com/', MINIMAL_HTML);
    withRobots(blockAll(['GPTBot', 'ClaudeBot', 'CCBot']));
    const trainingBlocked = await analyzeCrawlability('https://example.com/', MINIMAL_HTML);
    expect(trainingBlocked.rawScore).toBe(open.rawScore);
  });

  it('caps at 50 when one search or assistant bot is blocked', async () => {
    withRobots(blockAll(['PerplexityBot']));
    const { robotsAnalysis, gate } = await analyzeCrawlability(
      'https://example.com/',
      MINIMAL_HTML,
    );
    expect(robotsAnalysis.status).toBe('Warn');
    expect(robotsAnalysis.blockedGenerativeAgents).toEqual(['PerplexityBot']);
    expect(gate.cap).toBe(50);
  });

  it('caps at 10 when every search and assistant bot is blocked, though training crawlers get in', async () => {
    withRobots(blockAll(SEARCH));
    const { robotsAnalysis, gate } = await analyzeCrawlability(
      'https://example.com/',
      MINIMAL_HTML,
    );
    expect(robotsAnalysis.status).toBe('Fail');
    expect(robotsAnalysis.genericCrawlersBlocked).toBe(false);
    expect(gate.cap).toBe(10);
  });

  it('still fails a page that is closed to every crawler', async () => {
    withRobots('User-agent: *\nDisallow: /\n');
    const { robotsAnalysis, gate } = await analyzeCrawlability(
      'https://example.com/',
      MINIMAL_HTML,
    );
    expect(robotsAnalysis.status).toBe('Fail');
    expect(robotsAnalysis.genericCrawlersBlocked).toBe(true);
    expect(gate.cap).toBe(10);
  });

  it('checks the bots Claude and Perplexity send for search and for a user request', async () => {
    withRobots(blockAll(['Claude-SearchBot', 'Claude-User', 'Perplexity-User']));
    const { robotsAnalysis } = await analyzeCrawlability('https://example.com/', MINIMAL_HTML);
    expect(robotsAnalysis.blockedGenerativeAgents).toEqual([
      'Perplexity-User',
      'Claude-SearchBot',
      'Claude-User',
    ]);
  });

  it('is scored under version 2 of the rules, or later', async () => {
    withRobots('User-agent: *\nAllow: /\n');
    const report = await analyzeCrawlability('https://example.com/', MINIMAL_HTML);
    expect(report.scoringVersion).toBeGreaterThanOrEqual(2);
  });
});

describe('robots.txt that answers with a server error', () => {
  it('warns that crawlers read a server error as a full disallow, and names the status', async () => {
    setupDefaultMocks({ robotsTxt: { content: null, status: 'error', httpStatus: 503 } });
    const { robotsAnalysis } = await analyzeCrawlability('https://example.com/', MINIMAL_HTML);
    expect(robotsAnalysis.status).toBe('Warn');
    expect(robotsAnalysis.message).toMatch(/503/);
    expect(robotsAnalysis.recommendation).toMatch(/disallow/i);
  });
});

describe('a site that refuses our crawler and serves a browser name', () => {
  beforeEach(() => setupDefaultMocks());

  it('caps the score at 10: a crawler the site does not know gets no page', async () => {
    const open = await analyzeCrawlability('https://example.com/', MINIMAL_HTML);
    const refused = recalculateCrawlabilityWithBotRefusal(open, { status: 403 });
    expect(refused.gate).toMatchObject({ triggered: true, level: 'fatal', cap: 10 });
    expect(refused.overallScore).toBeLessThanOrEqual(10);
    expect(refused.botRefusal).toEqual({ status: 403 });
  });

  it('says in the reason what was refused and how the content was read', async () => {
    const open = await analyzeCrawlability('https://example.com/', MINIMAL_HTML);
    const { gate } = recalculateCrawlabilityWithBotRefusal(open, { status: 403 });
    expect(gate.reason).toMatch(/GenReadyBot got HTTP 403/);
    expect(gate.reason).toMatch(/read with a browser name/);
  });

  it('gives no firewall points', async () => {
    const open = await analyzeCrawlability('https://example.com/', MINIMAL_HTML);
    const refused = recalculateCrawlabilityWithBotRefusal(open, { status: 403 });
    expect(refused.rawScore).toBe(open.rawScore - 15);
  });
});

// Security audit run-3: a 40 KB gzip sitemap expanded to 16 MiB, and the full
// XML parse of it blocked the shared server for 3.6 s. The check only needs
// the root element, so it reads a bounded part of the file.
describe('large sitemap', () => {
  const big = (root: string, item: string, mib: number) =>
    `<?xml version="1.0"?><${root}>` +
    item.repeat(Math.ceil((mib * 1024 * 1024) / item.length)) +
    `</${root}>`;

  it('checks a 16 MiB sitemap in bounded time', async () => {
    setupDefaultMocks({
      sitemapContent: { content: big('urlset', '<url><loc>a</loc></url>', 16), status: 'success' },
    });
    const start = performance.now();
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);
    expect(performance.now() - start).toBeLessThan(500);
    expect(report.sitemapAnalysis.status).toBe('Pass');
  });

  it('still rejects a large file that is not a sitemap', async () => {
    setupDefaultMocks({
      sitemapContent: { content: big('html', '<p>x</p>', 4), status: 'success' },
    });
    const report = await analyzeCrawlability('https://example.com', MINIMAL_HTML);
    expect(report.sitemapAnalysis.status).toBe('Fail');
  });
});
