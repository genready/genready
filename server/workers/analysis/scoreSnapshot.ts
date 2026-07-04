import {
  calculateDetailedContentScore,
  calculateTotalAIReadinessScore,
  getCriticalCrawlabilityIssues,
  type ContentScoreResult,
} from '@shared/scoring';

export interface ScoreSnapshot {
  overall: number;
  contentScore: number;
  crawlabilityScore: number;
  contentBreakdown: ContentScoreResult;
  criticalIssueCount: number;
}

/**
 * Precompute the full score breakdown at analysis time so gated report
 * views can show every score without shipping the raw analysis blobs
 * (`llmData`, `deterministicData`, `aiPromptResults`).
 *
 * `reportForScoring` is the same object shape the worker already builds
 * for calculateTotalAIReadinessScore (url, deterministicData,
 * aiPromptResults, contentAuthor, contentPublishedDate,
 * contentLastUpdatedDate, llmData).
 */
export function buildScoreSnapshot(reportForScoring: any): ScoreSnapshot {
  const contentResult = calculateDetailedContentScore(reportForScoring);
  const overall = calculateTotalAIReadinessScore(reportForScoring);
  const crawlabilityScore =
    Math.round(
      ((reportForScoring.deterministicData as any)?.crawlability_analysis?.overallScore || 0) * 10,
    ) / 10;

  return {
    overall,
    contentScore: Math.round(contentResult.overall * 10 * 10) / 10,
    crawlabilityScore,
    contentBreakdown: contentResult,
    criticalIssueCount: getCriticalCrawlabilityIssues(reportForScoring).length,
  };
}
