import { describe, it, expect } from 'vitest';
import { lintSte } from './steLint';
import {
  MD_ROW_VALUES,
  MD_VARY_NOTE,
  MD_WARNING_MESSAGES,
  MD_REASON_SHORT,
  MD_REGISTRY_DESCRIPTION,
  mdResultMessage,
  mdFixSteps,
  mdSiteFix,
  mdHelpLink,
  mdCoverageSummary,
} from './markdownForAgents';
import type { MarkdownForAgentsDetails, MarkdownReason } from '../agentReadiness';

const REASONS: MarkdownReason[] = [
  'http_error',
  'html_returned',
  'wrong_content_type',
  'html_labelled_markdown',
  'empty_body',
  'alternate_broken',
  'timeout',
  'fetch_error',
  'unsafe_redirect',
];

const base: MarkdownForAgentsDetails = {
  source: null,
  reason: null,
  warnings: [],
  requestAccept: 'x',
  status: 406,
  contentType: 'text/plain',
  vary: null,
  alternateUrl: 'https://example.com/page.md',
  htmlBytes: 1000,
  markdownBytes: null,
  markdownBytesCapped: false,
  savingsPct: null,
  markdownTokens: null,
  originalTokens: null,
  preview: null,
};

function allDescriptiveStrings(): string[] {
  const out: string[] = [
    ...Object.values(MD_ROW_VALUES),
    MD_VARY_NOTE,
    ...Object.values(MD_WARNING_MESSAGES),
    ...Object.values(MD_REASON_SHORT),
    MD_REGISTRY_DESCRIPTION,
    mdResultMessage('detected', { ...base, source: 'negotiation' }),
    mdResultMessage('detected', { ...base, source: 'alternate' }),
    mdSiteFix({ state: 'none' }),
    mdSiteFix({ state: 'partial', failing: 3, checked: 10, topReason: 'html_returned' }),
    mdSiteFix({ state: 'vary' }),
  ];
  for (const reason of REASONS) {
    const status = ['timeout', 'fetch_error', 'unsafe_redirect'].includes(reason)
      ? 'unknown'
      : 'not_detected';
    out.push(mdResultMessage(status, { ...base, reason }));
  }
  return out;
}

function allFixSteps(): string[] {
  const cases: MarkdownForAgentsDetails[] = [
    ...REASONS.map((reason) => ({ ...base, reason })),
    { ...base, source: 'alternate' },
    { ...base, source: 'negotiation', warnings: ['vary_missing'] },
  ];
  return cases.flatMap((d) => mdFixSteps(d));
}

describe('Markdown for agents copy', () => {
  it('has a message for every reason', () => {
    for (const reason of REASONS) {
      expect(mdResultMessage('not_detected', { ...base, reason }).length).toBeGreaterThan(20);
    }
  });

  it('fills values into messages', () => {
    expect(mdResultMessage('not_detected', { ...base, reason: 'http_error' })).toContain('406');
    expect(mdResultMessage('not_detected', { ...base, reason: 'wrong_content_type' })).toContain(
      'text/plain',
    );
    expect(mdResultMessage('not_detected', { ...base, reason: 'alternate_broken' })).toContain(
      'https://example.com/page.md',
    );
  });

  it('falls back to a generic message for old reports without details', () => {
    expect(mdResultMessage('not_detected', null)).toMatch(/did not send a markdown version/);
    expect(mdResultMessage('detected', null)).toMatch(/sends a markdown version/);
  });

  it('gives fix steps for every reason, the alternate source and the Vary warning', () => {
    for (const reason of REASONS) expect(mdFixSteps({ ...base, reason }).length).toBeGreaterThan(0);
    expect(mdFixSteps({ ...base, source: 'alternate' }).length).toBeGreaterThan(0);
    expect(
      mdFixSteps({ ...base, source: 'negotiation', warnings: ['vary_missing'] }).join(' '),
    ).toContain('Vary: Accept');
    expect(mdFixSteps({ ...base, source: 'negotiation' })).toEqual([]);
  });

  it('keeps every descriptive string inside the STE limits', () => {
    const problems = allDescriptiveStrings().flatMap((s) => lintSte(s));
    expect(problems).toEqual([]);
  });

  it('keeps every fix step inside the procedural limit', () => {
    const problems = allFixSteps().flatMap((s) => lintSte(s, { maxWords: 20 }));
    expect(problems).toEqual([]);
  });
});

describe('mdSiteFix plural', () => {
  it('agrees the verb with one page', () => {
    expect(mdSiteFix({ state: 'partial', failing: 1, checked: 1 })).toMatch(
      /^1 of 1 page does not send a markdown version\./,
    );
    expect(mdSiteFix({ state: 'partial', failing: 1, checked: 3 })).toMatch(
      /^1 of 3 pages does not send a markdown version\./,
    );
    expect(mdSiteFix({ state: 'partial', failing: 3, checked: 10 })).toMatch(
      /^3 of 10 pages do not send a markdown version\./,
    );
  });
});

describe('mdCoverageSummary', () => {
  it('summarises coverage, alternate pages, savings and unknown pages', () => {
    expect(
      mdCoverageSummary({
        checkedPages: 40,
        servedPages: 12,
        viaAlternatePages: 2,
        unknownPages: 3,
        failingPages: [],
        failingPagesTotal: 28,
        varyMissingPages: [],
        varyMissingTotal: 0,
        medianSavingsPct: 85,
      }),
    ).toEqual([
      'Served on 12 of 40 pages (2 via .md link).',
      'Markdown is 85% smaller than HTML (median).',
      'We could not do the check on 3 pages.',
    ]);
  });

  const cov = {
    checkedPages: 1,
    servedPages: 1,
    viaAlternatePages: 0,
    unknownPages: 0,
    failingPages: [],
    failingPagesTotal: 0,
    varyMissingPages: [],
    varyMissingTotal: 0,
    medianSavingsPct: null,
  };

  it('uses the singular for one page', () => {
    expect(mdCoverageSummary({ ...cov, unknownPages: 1 })).toEqual([
      'Served on 1 of 1 page.',
      'We could not do the check on 1 page.',
    ]);
  });

  it('omits the served line when no page could be checked', () => {
    const c = { ...cov, checkedPages: 0, servedPages: 0, unknownPages: 2 };
    expect(mdCoverageSummary(c)).toEqual(['We could not do the check on 2 pages.']);
    expect(mdCoverageSummary({ ...c, unknownPages: 1 })).toEqual([
      'We could not do the check on 1 page.',
    ]);
  });

  it('keeps the singular lines inside the STE limits', () => {
    const lines = [
      ...mdCoverageSummary({ ...cov, unknownPages: 1 }),
      ...mdCoverageSummary({ ...cov, checkedPages: 0, servedPages: 0, unknownPages: 1 }),
      mdSiteFix({ state: 'partial', failing: 1, checked: 1, topReason: 'html_returned' }),
    ];
    expect(lines.flatMap((l) => lintSte(l))).toEqual([]);
  });

  it('keeps each line inside the STE limits', () => {
    const lines = mdCoverageSummary({
      checkedPages: 1,
      servedPages: 0,
      viaAlternatePages: 0,
      unknownPages: 1,
      failingPages: [],
      failingPagesTotal: 1,
      varyMissingPages: [],
      varyMissingTotal: 0,
      medianSavingsPct: null,
    });
    expect(lines.flatMap((l) => lintSte(l))).toEqual([]);
  });
});

describe('mdHelpLink', () => {
  it('sends setup-type results to the platform guides', () => {
    expect(mdHelpLink(null)).toEqual({
      href: '/help/markdown-content-negotiation#platform-guides',
      text: 'Open the setup guide',
    });
    expect(mdHelpLink({ ...base, reason: 'html_returned' }).href).toBe(
      '/help/markdown-content-negotiation#platform-guides',
    );
  });

  it('sends other results to their row in the results table', () => {
    const cases: Array<[Partial<MarkdownForAgentsDetails>, string]> = [
      [{ reason: 'wrong_content_type' }, 'reason-wrong-content-type'],
      [{ reason: 'html_labelled_markdown' }, 'reason-html-labelled-markdown'],
      [{ reason: 'empty_body' }, 'reason-empty-body'],
      [{ reason: 'http_error' }, 'reason-http-error'],
      [{ reason: 'alternate_broken' }, 'reason-alternate-broken'],
      [{ reason: 'timeout' }, 'reason-check-failed'],
      [{ reason: 'fetch_error' }, 'reason-check-failed'],
      [{ reason: 'unsafe_redirect' }, 'reason-check-failed'],
      [{ source: 'alternate' }, 'reason-alternate'],
      [{ source: 'negotiation', warnings: ['vary_missing'] }, 'reason-vary-missing'],
    ];
    for (const [over, anchor] of cases) {
      const link = mdHelpLink({ ...base, ...over });
      expect(link.href).toBe(`/help/markdown-content-negotiation#${anchor}`);
      expect(link.text).toBe('Read what this result means');
    }
  });

  it('keeps every link text inside the STE limits', () => {
    expect(lintSte(mdHelpLink(null).text)).toEqual([]);
    expect(lintSte(mdHelpLink({ ...base, reason: 'empty_body' }).text)).toEqual([]);
  });
});
