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
