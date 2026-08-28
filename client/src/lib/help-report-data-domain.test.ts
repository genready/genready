import { describe, it, expect } from 'vitest';
import type { AggregatedIssue } from './api-domains';
import { buildDomainHelpReportData } from './help-report-data-domain';

function makeIssue(overrides: Partial<AggregatedIssue> = {}): AggregatedIssue {
  return {
    metric: 'Heading Structure',
    category: 'content',
    maxSeverity: 'high',
    affectedPageCount: 18,
    scannedPageCount: 18,
    confidence: 'exact',
    bySection: [],
    examplePages: [],
    commonFix: 'Ensure exactly one H1.',
    commonProblem: 'Several pages skip a heading level.',
    ...overrides,
  } as AggregatedIssue;
}

describe('buildDomainHelpReportData', () => {
  it('keys by metric and uses the formatter output verbatim', () => {
    const data = buildDomainHelpReportData([makeIssue()]);

    expect(data['Heading Structure'].value).toBe('18 pages affected');
    expect(data['Heading Structure'].summary).toBe('Several pages skip a heading level.');
  });

  it('keeps the tilde the formatter adds to an extrapolated count', () => {
    const data = buildDomainHelpReportData([
      makeIssue({ affectedPageCount: 1240, confidence: 'medium' }),
    ]);

    // Verbatim formatter output. If this ever reads "1,240 of N", a denominator
    // has been invented and issue-impact-format's honesty contract is broken.
    expect(data['Heading Structure'].value).toBe('~1,240 pages affected');
  });

  it('singularises a single affected page', () => {
    const data = buildDomainHelpReportData([makeIssue({ affectedPageCount: 1 })]);
    expect(data['Heading Structure'].value).toBe('1 page affected');
  });

  it('falls back to commonFix when commonProblem is empty', () => {
    const data = buildDomainHelpReportData([
      makeIssue({ metric: 'Quick Win', commonProblem: '', commonFix: 'Add a summary table.' }),
    ]);

    expect(data['Quick Win'].summary).toBe('Add a summary table.');
  });

  it('returns an empty map for no issues', () => {
    expect(buildDomainHelpReportData([])).toEqual({});
  });

  it('does not resolve a "constructor" metric through Object.prototype', () => {
    // Metric names are model-generated (shared/fixChecklist.ts), not a
    // closed enum. Without Object.hasOwn, `data[issue.metric]` for a
    // "constructor"-named metric resolves through the prototype chain to
    // Object.prototype.constructor (truthy), so the "already seen" guard
    // would skip the issue and it would never get an entry at all.
    const data = buildDomainHelpReportData([makeIssue({ metric: 'constructor' })]);

    expect(data.constructor).toEqual({
      value: '18 pages affected',
      summary: 'Several pages skip a heading level.',
    });
  });

  it('keeps the first entry when a metric appears twice', () => {
    const data = buildDomainHelpReportData([
      makeIssue({ affectedPageCount: 18 }),
      makeIssue({ affectedPageCount: 3 }),
    ]);

    expect(data['Heading Structure'].value).toBe('18 pages affected');
  });
});
