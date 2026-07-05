import { useMemo } from 'react';
import {
  calculateDetailedContentScore,
  calculateTotalAIReadinessScore,
  getReadinessDescription,
  type ContentScoreResult,
  type ReadinessDescription,
} from '@shared/scoring';

/**
 * Precomputed score breakdown persisted on `finalScores.snapshot` at analysis
 * completion (server/workers/analysis/scoreSnapshot.ts). Mirrored here so the
 * client doesn't need to import server-only modules - keep in sync with the
 * server's `ScoreSnapshot` type.
 */
export interface ScoreSnapshot {
  overall: number;
  contentScore: number;
  crawlabilityScore: number;
  contentBreakdown: ContentScoreResult;
  criticalIssueCount: number;
}

export interface ReportScores {
  contentScore: ContentScoreResult;
  crawlabilityScore: number;
  totalAIReadinessScore: number;
  readinessDescription: ReadinessDescription;
  criticalIssueCount: number;
}

const EMPTY_CONTENT_SCORE: ContentScoreResult = {
  overall: 0,
  breakdown: {},
  isHomepageOptimized: false,
  categories: {},
  modifiers: { author: 0, tone: 0, aiText: 0 },
};

const EMPTY_SCORES: ReportScores = {
  contentScore: EMPTY_CONTENT_SCORE,
  crawlabilityScore: 0,
  totalAIReadinessScore: 0,
  readinessDescription: { text: 'Poor', color: 'text-red-600' },
  criticalIssueCount: 0,
};

/**
 * Snapshot-first score resolution, exported as a pure function for unit
 * testing (the `useReportScores` hook below is just a `useMemo` wrapper).
 *
 * Priority order:
 * 1. `finalScores.snapshot` - precomputed at analysis time (Task 5), present
 *    on every report analyzed after the pricing-pivot rollout. Locked
 *    viewers get every score from here since the raw blobs are nulled out
 *    server-side; fully-entitled viewers get it too (cheaper than
 *    recomputing client-side, and guaranteed to match what the server saw).
 * 2. Client-side computation from the raw blobs - only reachable when the
 *    blobs are present but no snapshot exists (fully-entitled viewer of a
 *    pre-pivot report that predates Task 5).
 * 3. Legacy top-level `finalScores` fields (`overall` / `content_score` /
 *    `crawlability_score`) - covers locked viewers of pre-pivot reports
 *    that have neither a snapshot nor blobs.
 * 4. Zeroed defaults - no report, or a report with no scores at all.
 */
export function computeReportScores(report: any): ReportScores {
  if (!report) return EMPTY_SCORES;

  const finalScores = (report.finalScores as Record<string, any> | null) ?? null;
  const snapshot = finalScores?.snapshot as ScoreSnapshot | undefined;

  if (snapshot) {
    const overall = snapshot.overall ?? 0;
    return {
      contentScore: snapshot.contentBreakdown ?? EMPTY_CONTENT_SCORE,
      crawlabilityScore: snapshot.crawlabilityScore ?? 0,
      totalAIReadinessScore: overall,
      readinessDescription: getReadinessDescription(overall),
      criticalIssueCount: snapshot.criticalIssueCount ?? 0,
    };
  }

  // No snapshot, but the raw blobs are present: fully-entitled viewer of a
  // pre-pivot report. Compute client-side using the same algorithm the
  // server uses (@shared/scoring), so this never disagrees with a snapshot
  // computed for the same data.
  if (report.deterministicData) {
    const contentScore = calculateDetailedContentScore(report);
    const crawlabilityScore =
      (report.deterministicData as any)?.crawlability_analysis?.overallScore || 0;
    const totalAIReadinessScore = calculateTotalAIReadinessScore(report);
    return {
      contentScore,
      crawlabilityScore,
      totalAIReadinessScore,
      readinessDescription: getReadinessDescription(totalAIReadinessScore),
      criticalIssueCount: 0,
    };
  }

  // Neither snapshot nor blobs: locked viewer of a pre-pivot report (or a
  // report that failed before scoring). Fall back to whatever legacy
  // top-level finalScores fields exist rather than crashing or showing 0s
  // for everything.
  if (finalScores) {
    const overall = finalScores.overall ?? finalScores.overall_score ?? 0;
    const contentScoreValue = finalScores.content_score ?? 0; // 0-100 scale
    const crawlabilityScore = finalScores.crawlability_score ?? 0;
    return {
      contentScore: { ...EMPTY_CONTENT_SCORE, overall: contentScoreValue / 10 },
      crawlabilityScore,
      totalAIReadinessScore: overall,
      readinessDescription: getReadinessDescription(overall),
      criticalIssueCount: 0,
    };
  }

  return EMPTY_SCORES;
}

export function useReportScores(report: any): ReportScores {
  return useMemo(() => computeReportScores(report), [report]);
}
