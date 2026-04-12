import { describe, it, expect, vi } from 'vitest';

vi.mock('../db', () => ({ db: {} }));

import {
  computeDomainIssues,
  sortIssues,
  type PageWithReport,
  type AggregatedIssue,
} from '../services/domainIssuesAggregator';

function fakeReport(contentScore: number): any {
  return {
    id: 'r-' + Math.random().toString(36).slice(2, 8),
    deterministicData: {
      crawlability_analysis: {
        overallScore: 100,
        gates: { paywall: false, waf: false },
      },
      technicalTrust: { hasMetaDescription: true, hasCanonical: true },
      schemaAnalysis: { present: true, types: ['Article'], valid: true },
    },
    finalScores: {
      overall: contentScore,
      content_score: contentScore,
      crawlability_score: 100,
    },
    contentSignals: {
      entityRatio: 0.05,
      densityScore: 5,
    },
  };
}

describe('computeDomainIssues', () => {
  it('returns empty array for empty input', () => {
    expect(computeDomainIssues([])).toEqual([]);
  });

  it('returns empty array when no page has a report', () => {
    const pages: PageWithReport[] = [
      { id: 'p1', url: 'https://a.com/', pageType: 'homepage', status: 'complete', report: null },
    ];
    expect(computeDomainIssues(pages)).toEqual([]);
  });

  it('aggregates issues with valid shape', () => {
    const pages: PageWithReport[] = [
      {
        id: 'p1',
        url: 'https://a.com/post1',
        pageType: 'blog_post',
        status: 'complete',
        report: fakeReport(30),
      },
      {
        id: 'p2',
        url: 'https://a.com/post2',
        pageType: 'blog_post',
        status: 'complete',
        report: fakeReport(40),
      },
    ];
    const issues = computeDomainIssues(pages);
    for (const issue of issues) {
      expect(issue.affectedPageCount).toBeGreaterThan(0);
      expect(issue.affectedPages.length).toBe(issue.affectedPageCount);
      expect(['content', 'crawlability']).toContain(issue.category);
      expect(['critical', 'high', 'medium', 'low']).toContain(issue.maxSeverity);
    }
  });
});

describe('sortIssues', () => {
  it('sorts by severity (critical first) then by count desc', () => {
    const makeIssue = (
      metric: string,
      category: 'content' | 'crawlability',
      maxSeverity: AggregatedIssue['maxSeverity'],
      count: number
    ): AggregatedIssue => ({
      metric,
      category,
      maxSeverity,
      affectedPageCount: count,
      affectedPages: [],
      commonFix: '',
      commonProblem: '',
    });

    const out = sortIssues([
      makeIssue('B', 'content', 'medium', 10),
      makeIssue('A', 'content', 'critical', 2),
      makeIssue('C', 'content', 'critical', 5),
      makeIssue('D', 'crawlability', 'high', 20),
    ]);
    expect(out.map((i) => i.metric)).toEqual(['C', 'A', 'D', 'B']);
  });
});
