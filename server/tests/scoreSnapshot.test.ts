import { describe, it, expect } from 'vitest';
import { buildScoreSnapshot } from '../workers/analysis/scoreSnapshot';

// Minimal fixture copied from server/tests/scoring.test.ts's makeMinimalReport —
// the scoring functions tolerate a mostly-empty report, so this is enough to
// verify the snapshot's shape without re-testing score correctness.
function makeMinimalReport(overrides: any = {}) {
  return {
    url: 'https://example.com/article/test',
    deterministicData: {},
    aiPromptResults: {},
    contentAuthor: null,
    contentPublishedDate: null,
    contentLastUpdatedDate: null,
    llmData: null,
    ...overrides,
  };
}

describe('buildScoreSnapshot', () => {
  it('produces a complete snapshot from a minimal scoring input', () => {
    const snapshot = buildScoreSnapshot(makeMinimalReport());

    expect(typeof snapshot.overall).toBe('number');
    expect(typeof snapshot.contentScore).toBe('number');
    expect(typeof snapshot.crawlabilityScore).toBe('number');
    expect(snapshot.contentBreakdown).toBeDefined();
    expect(snapshot.contentBreakdown.categories).toBeDefined();
    expect(typeof snapshot.criticalIssueCount).toBe('number');
    expect(snapshot.criticalIssueCount).toBe(0);
  });

  it('reads crawlabilityScore from deterministicData.crawlability_analysis.overallScore', () => {
    const snapshot = buildScoreSnapshot(
      makeMinimalReport({
        deterministicData: {
          crawlability_analysis: { overallScore: 72.345 },
        },
      }),
    );

    expect(snapshot.crawlabilityScore).toBe(72.3);
  });

  it('counts critical crawlability issues without leaking issue detail', () => {
    const snapshot = buildScoreSnapshot(
      makeMinimalReport({
        deterministicData: {
          crawlability_analysis: {
            overallScore: 50,
            httpsAnalysis: { status: 'Fail' },
          },
        },
      }),
    );

    expect(snapshot.criticalIssueCount).toBe(1);
    expect((snapshot as any).criticalIssues).toBeUndefined();
  });
});
