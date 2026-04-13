import { describe, it, expect } from 'vitest';
import { computeSiteAnalysisDelta } from '../services/siteAnalysisDelta';

describe('computeSiteAnalysisDelta', () => {
  it('computes aggregate score deltas', () => {
    const result = computeSiteAnalysisDelta(
      { overall: 60, content: 70, crawlability: 50 },
      { overall: 68, content: 72, crawlability: 64 },
      [],
      [],
      { totalIssues: 0, byMetric: {} },
      { totalIssues: 0, byMetric: {} },
    );
    expect(result.aggregate.overall.delta).toBe(8);
    expect(result.aggregate.content.delta).toBe(2);
    expect(result.aggregate.crawlability.delta).toBe(14);
  });

  it('classifies pages as improved / regressed / unchanged', () => {
    const prev = [
      { url: 'https://x.com/a', overall: 50 },
      { url: 'https://x.com/b', overall: 80 },
      { url: 'https://x.com/c', overall: 70 },
    ];
    const curr = [
      { url: 'https://x.com/a', overall: 65 }, // improved (+15)
      { url: 'https://x.com/b', overall: 72 }, // regressed (-8)
      { url: 'https://x.com/c', overall: 70.5 }, // unchanged (<1)
    ];
    const result = computeSiteAnalysisDelta(
      {},
      {},
      prev,
      curr,
      { totalIssues: 0, byMetric: {} },
      { totalIssues: 0, byMetric: {} },
    );
    expect(result.pages.improved).toHaveLength(1);
    expect(result.pages.improved[0].delta).toBe(15);
    expect(result.pages.regressed).toHaveLength(1);
    expect(result.pages.regressed[0].delta).toBe(-8);
    expect(result.pages.unchanged).toBe(1);
  });

  it('identifies added and removed pages', () => {
    const prev = [
      { url: 'https://x.com/a', overall: 50 },
      { url: 'https://x.com/b', overall: 80 },
    ];
    const curr = [
      { url: 'https://x.com/a', overall: 50 },
      { url: 'https://x.com/c', overall: 60 },
    ];
    const result = computeSiteAnalysisDelta(
      {},
      {},
      prev,
      curr,
      { totalIssues: 0, byMetric: {} },
      { totalIssues: 0, byMetric: {} },
    );
    expect(result.pages.added).toEqual(['https://x.com/c']);
    expect(result.pages.removed).toEqual(['https://x.com/b']);
  });

  it('identifies resolved and newly raised issues', () => {
    const result = computeSiteAnalysisDelta(
      {},
      {},
      [],
      [],
      { totalIssues: 30, byMetric: { 'Schema Markup': 12, 'Internal Links': 18 } },
      { totalIssues: 22, byMetric: { 'Internal Links': 18, 'AI Text': 4 } },
    );
    expect(result.issues.resolved).toEqual([{ metric: 'Schema Markup', delta: -12 }]);
    expect(result.issues.newlyRaised).toEqual([{ metric: 'AI Text', delta: 4 }]);
    expect(result.issues.worsened).toEqual([]);
    expect(result.issues.improved).toEqual([]);
  });

  it('tracks worsened and improved issue counts', () => {
    const result = computeSiteAnalysisDelta(
      {},
      {},
      [],
      [],
      { totalIssues: 30, byMetric: { 'Schema Markup': 10, 'Loading Speed': 5 } },
      { totalIssues: 30, byMetric: { 'Schema Markup': 8, 'Loading Speed': 9 } },
    );
    expect(result.issues.improved).toEqual([{ metric: 'Schema Markup', delta: -2 }]);
    expect(result.issues.worsened).toEqual([{ metric: 'Loading Speed', delta: 4 }]);
  });

  it('handles nulls gracefully', () => {
    const result = computeSiteAnalysisDelta(
      { overall: undefined },
      { overall: 72 },
      [{ url: 'https://x.com/a', overall: null }],
      [{ url: 'https://x.com/a', overall: 72 }],
      { totalIssues: 0, byMetric: {} },
      { totalIssues: 0, byMetric: {} },
    );
    expect(result.aggregate.overall.delta).toBeNull();
    // Page has null previous overall, so it shouldn't appear in improved/regressed/unchanged.
    expect(result.pages.improved).toHaveLength(0);
    expect(result.pages.regressed).toHaveLength(0);
    expect(result.pages.unchanged).toBe(0);
  });
});
