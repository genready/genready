import { describe, it, expect } from 'vitest';
import { computeReportScores } from './use-report-scores';
import { getReadinessDescription } from '@shared/scoring';

// Minimal fixture mirroring server/tests/scoreSnapshot.test.ts's
// makeMinimalReport - the shared scoring functions tolerate a mostly-empty
// report, so this is enough to exercise the fallback chain without needing
// full analysis fixtures.
function makeMinimalReport(overrides: Record<string, any> = {}) {
  return {
    url: 'https://example.com/article/test',
    deterministicData: {},
    aiPromptResults: {},
    contentAuthor: null,
    contentPublishedDate: null,
    contentLastUpdatedDate: null,
    llmData: null,
    finalScores: null,
    ...overrides,
  };
}

describe('computeReportScores', () => {
  it('returns zeroed defaults for a null report', () => {
    const scores = computeReportScores(null);
    expect(scores.totalAIReadinessScore).toBe(0);
    expect(scores.crawlabilityScore).toBe(0);
    expect(scores.contentScore.overall).toBe(0);
    // A zero score is a Fail, the same label a real report with 0 gets.
    expect(scores.readinessDescription).toEqual(getReadinessDescription(0));
    expect(scores.readinessDescription.text).toBe('Fail');
  });

  it('prefers finalScores.snapshot when present (locked-viewer path: no blobs at all)', () => {
    const report = makeMinimalReport({
      deterministicData: null,
      aiPromptResults: null,
      finalScores: {
        overall: 72,
        content_score: 65,
        crawlability_score: 80,
        snapshot: {
          overall: 72,
          contentScore: 65,
          crawlabilityScore: 80,
          contentBreakdown: {
            overall: 6.5,
            categories: {},
            isHomepageOptimized: false,
            modifiers: { author: 0, tone: 0, aiText: 0 },
            breakdown: {},
          },
          criticalIssueCount: 2,
        },
      },
    });

    const scores = computeReportScores(report);
    expect(scores.totalAIReadinessScore).toBe(72);
    expect(scores.crawlabilityScore).toBe(80);
    expect(scores.contentScore.overall).toBe(6.5);
    expect(scores.criticalIssueCount).toBe(2);
    expect(scores.readinessDescription.text).toBe('Fair');
  });

  it('uses finalScores.snapshot even when blobs are also present (fully-entitled viewer)', () => {
    const report = makeMinimalReport({
      deterministicData: { crawlability_analysis: { overallScore: 10 } },
      finalScores: {
        snapshot: {
          overall: 90,
          contentScore: 88,
          crawlabilityScore: 95,
          contentBreakdown: {
            overall: 8.8,
            categories: {},
            isHomepageOptimized: false,
            modifiers: { author: 0, tone: 0, aiText: 0 },
            breakdown: {},
          },
          criticalIssueCount: 0,
        },
      },
    });

    const scores = computeReportScores(report);
    // Snapshot wins over the (very different) live deterministicData value.
    expect(scores.totalAIReadinessScore).toBe(90);
    expect(scores.crawlabilityScore).toBe(95);
  });

  it('falls back to client-side computation when blobs exist but no snapshot (pre-pivot report)', () => {
    const report = makeMinimalReport({
      deterministicData: { crawlability_analysis: { overallScore: 55 } },
    });

    const scores = computeReportScores(report);
    expect(typeof scores.totalAIReadinessScore).toBe('number');
    expect(scores.crawlabilityScore).toBe(55);
    expect(scores.contentScore.categories).toBeDefined();
  });

  it('degrades to legacy top-level finalScores fields when neither snapshot nor blobs exist', () => {
    const report = makeMinimalReport({
      deterministicData: null,
      aiPromptResults: null,
      finalScores: {
        overall: 61,
        content_score: 50,
        crawlability_score: 70,
      },
    });

    const scores = computeReportScores(report);
    expect(scores.totalAIReadinessScore).toBe(61);
    expect(scores.crawlabilityScore).toBe(70);
    expect(scores.contentScore.overall).toBe(5); // content_score (0-100) / 10
    expect(scores.readinessDescription.text).toBe('Fair');
  });

  it('degrades to legacy overall_score field name when overall is absent', () => {
    const report = makeMinimalReport({
      deterministicData: null,
      aiPromptResults: null,
      finalScores: { overall_score: 33 },
    });

    const scores = computeReportScores(report);
    expect(scores.totalAIReadinessScore).toBe(33);
  });

  it('returns zeroed defaults when finalScores exists but is empty', () => {
    const report = makeMinimalReport({
      deterministicData: null,
      aiPromptResults: null,
      finalScores: {},
    });

    const scores = computeReportScores(report);
    expect(scores.totalAIReadinessScore).toBe(0);
    expect(scores.crawlabilityScore).toBe(0);
    expect(scores.contentScore.overall).toBe(0);
  });
});
