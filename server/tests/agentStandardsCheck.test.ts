import { describe, it, expect } from 'vitest';
import type { MarkdownForAgentsDetails } from '@shared/agentReadiness';
import { computeAgentStandards, AGENT_STANDARDS } from '../services/siteChecks/agentStandards';

describe('computeAgentStandards', () => {
  it('dedupes with any-page-detected semantics', () => {
    const reports = [
      { mcpServerCard: { status: 'not_detected' }, x402: { status: 'detected' } },
      { mcpServerCard: { status: 'detected' }, nlweb: { status: 'unknown' } },
      undefined, // pre-agent-readiness report without the key
    ];
    const result = computeAgentStandards(
      reports.map((r, i) => ({ url: `https://x.com/${i}`, agentReadiness: r })),
    );
    // AI usage preferences is a row but not a counted standard.
    expect(result.totalCount).toBe(AGENT_STANDARDS.length - 1);
    expect(result.detectedCount).toBe(2);
    expect(result.standards.find((s) => s.key === 'mcpServerCard')!.detected).toBe(true);
    expect(result.standards.find((s) => s.key === 'x402')!.detected).toBe(true);
    expect(result.standards.find((s) => s.key === 'nlweb')!.detected).toBe(false);
    expect(result.status).toBe('pass');
  });

  it('warns when nothing is detected and every entry has fix text', () => {
    const result = computeAgentStandards([{ url: 'https://x.com/', agentReadiness: {} }]);
    expect(result.detectedCount).toBe(0);
    expect(result.status).toBe('warn');
    for (const s of result.standards) {
      expect(s.fix.length).toBeGreaterThan(10);
      expect(s.label.length).toBeGreaterThan(2);
    }
  });
});

const det = (over: Partial<MarkdownForAgentsDetails>): MarkdownForAgentsDetails => ({
  source: null,
  reason: null,
  warnings: [],
  requestAccept: 'x',
  status: 200,
  contentType: null,
  vary: null,
  alternateUrl: null,
  htmlBytes: null,
  markdownBytes: null,
  markdownBytesCapped: false,
  savingsPct: null,
  markdownTokens: null,
  originalTokens: null,
  preview: null,
  ...over,
});

const page = (url: string, status: string, details?: MarkdownForAgentsDetails) => ({
  url,
  agentReadiness: {
    markdownNegotiation: { status, message: '', ...(details ? { details } : {}) },
  },
});

const md = (pages: ReturnType<typeof page>[]) =>
  computeAgentStandards(pages).standards.find((s) => s.key === 'markdownNegotiation')!;

describe('markdown coverage', () => {
  it('counts served, alternate, failing and unknown pages', () => {
    const entry = md([
      page('https://x.com/a', 'detected', det({ source: 'negotiation', savingsPct: 80 })),
      page('https://x.com/b', 'detected', det({ source: 'alternate', savingsPct: 60 })),
      page('https://x.com/d', 'not_detected', det({ reason: 'html_returned' })),
      page('https://x.com/c', 'not_detected', det({ reason: 'html_returned' })),
      page('https://x.com/e', 'unknown', det({ reason: 'timeout' })),
    ]);
    expect(entry.detected).toBe(true);
    expect(entry.label).toBe('Markdown for agents');
    expect(entry.coverage).toEqual({
      checkedPages: 4,
      servedPages: 2,
      viaAlternatePages: 1,
      unknownPages: 1,
      failingPages: [
        { url: 'https://x.com/c', reason: 'html_returned' },
        { url: 'https://x.com/d', reason: 'html_returned' },
      ],
      failingPagesTotal: 2,
      varyMissingPages: [],
      varyMissingTotal: 0,
      medianSavingsPct: 70,
    });
    expect(entry.fix).toContain('2 of 4 pages');
    expect(entry.fix).toContain('the server sends HTML');
  });

  it('caps the lists at 10 but keeps the totals', () => {
    const pages = Array.from({ length: 12 }, (_, i) =>
      page(
        `https://x.com/${String(i).padStart(2, '0')}`,
        'detected',
        det({ source: 'negotiation', warnings: ['vary_missing'] }),
      ),
    );
    pages.push(
      ...Array.from({ length: 12 }, (_, i) =>
        page(`https://x.com/f${i}`, 'not_detected', det({ reason: 'empty_body' })),
      ),
    );
    const c = md(pages).coverage!;
    expect(c.failingPages).toHaveLength(10);
    expect(c.failingPagesTotal).toBe(12);
    expect(c.varyMissingPages).toHaveLength(10);
    expect(c.varyMissingTotal).toBe(12);
  });

  it('counts old reports without details by status, with no reason', () => {
    const c = md([
      page('https://x.com/a', 'detected'),
      page('https://x.com/b', 'not_detected'),
    ]).coverage!;
    expect(c).toMatchObject({
      checkedPages: 2,
      servedPages: 1,
      viaAlternatePages: 0,
      medianSavingsPct: null,
    });
    expect(c.failingPages).toEqual([{ url: 'https://x.com/b', reason: null }]);
  });

  it('keeps the any-page pass rule (regression)', () => {
    const entry = md([
      page('https://x.com/a', 'detected', det({ source: 'negotiation' })),
      ...Array.from({ length: 9 }, (_, i) =>
        page(`https://x.com/n${i}`, 'not_detected', det({ reason: 'html_returned' })),
      ),
    ]);
    expect(entry.detected).toBe(true);
  });

  it('chooses the fix text by state', () => {
    expect(
      md([page('https://x.com/a', 'not_detected', det({ reason: 'html_returned' }))]).fix,
    ).toMatch(/^Send a markdown version/);
    expect(
      md([
        page(
          'https://x.com/a',
          'detected',
          det({ source: 'negotiation', warnings: ['vary_missing'] }),
        ),
      ]).fix,
    ).toMatch(/^Add Vary: Accept/);
    expect(md([page('https://x.com/a', 'detected', det({ source: 'negotiation' }))]).fix).toBe('');
  });

  it('gives an empty fix when no page could be checked', () => {
    const entry = md([
      page('https://x.com/a', 'unknown', det({ reason: 'timeout' })),
      page('https://x.com/b', 'unknown', det({ reason: 'fetch_error' })),
    ]);
    expect(entry.coverage).toMatchObject({ checkedPages: 0, unknownPages: 2 });
    expect(entry.fix).toBe('');
  });

  it('still gives the setup fix when some pages were checked and none served', () => {
    const entry = md([
      page('https://x.com/a', 'unknown', det({ reason: 'timeout' })),
      page('https://x.com/b', 'not_detected', det({ reason: 'html_returned' })),
    ]);
    expect(entry.fix).toMatch(/^Send a markdown version/);
  });

  it('names no top reason when no reason has a majority', () => {
    const entry = md([
      page('https://x.com/a', 'detected', det({ source: 'negotiation' })),
      page('https://x.com/b', 'not_detected', det({ reason: 'html_returned' })),
      page('https://x.com/c', 'not_detected', det({ reason: 'empty_body' })),
    ]);
    expect(entry.fix).not.toContain('most frequent');
  });

  it('adds coverage only to the markdown entry', () => {
    const result = computeAgentStandards([
      page('https://x.com/a', 'detected', det({ source: 'negotiation' })),
    ]);
    for (const s of result.standards) {
      if (s.key !== 'markdownNegotiation') expect(s.coverage).toBeUndefined();
    }
  });
});

describe('AI usage preferences in agent standards', () => {
  const page = { url: 'https://x.com/', agentReadiness: {} };
  const entry = (r: ReturnType<typeof computeAgentStandards>) =>
    r.standards.find((s) => s.key === 'aiUsagePreferences')!;

  it('reads detection from the site robots.txt', () => {
    const result = computeAgentStandards([page], 'User-agent: *\nContent-Signal: ai-train=no\n');
    expect(entry(result).detected).toBe(true);
    expect(entry(result).aiUsageIssues).toEqual([]);
  });

  it('keeps errors and warnings on the entry, but not missing or information', () => {
    const txt =
      'User-agent: GPTBot\nContent-Signal: ai-train=no, use=x\nUser-agent: Googlebot\nDisallow: /p\n';
    const codes = entry(computeAgentStandards([page], txt)).aiUsageIssues!.map((i) => i.code);
    expect(codes).toEqual(['between_agents']);
  });

  it('falls back to page reports when the robots.txt text is unknown', () => {
    const detectedPage = {
      url: 'https://x.com/',
      agentReadiness: { aiUsagePreferences: { status: 'detected' } },
    };
    const result = computeAgentStandards([detectedPage], null);
    expect(entry(result).detected).toBe(true);
    expect(entry(result).aiUsageIssues).toBeUndefined();
  });
});

describe('AI usage preferences do not change the site standards count', () => {
  it('keeps status, detected count and total to the 8 counted standards', () => {
    const result = computeAgentStandards(
      [{ url: 'https://x.com/', agentReadiness: {} }],
      'User-agent: *\nContent-Signal: ai-train=no\n',
    );
    expect(result.standards.find((s) => s.key === 'aiUsagePreferences')!.detected).toBe(true);
    expect(result.detectedCount).toBe(0);
    expect(result.totalCount).toBe(8);
    expect(result.status).toBe('warn');
  });
});
