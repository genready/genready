import { useMemo } from 'react';
import {
  calculateDetailedContentScore,
  calculateTotalAIReadinessScore,
  getReadinessDescription,
  ContentScoreResult,
  ReadinessDescription,
} from '@/lib/scoring';

interface ReportScores {
  contentScore: ContentScoreResult;
  crawlabilityScore: number;
  totalAIReadinessScore: number;
  readinessDescription: ReadinessDescription;
}

export function useReportScores(report: any): ReportScores {
  return useMemo(() => {
    if (!report) {
      return {
        contentScore: {
          overall: 0,
          breakdown: {},
          isHomepageOptimized: false,
          categories: {},
          modifiers: { author: 0, tone: 0, aiText: 0 },
        },
        crawlabilityScore: 0,
        totalAIReadinessScore: 0,
        readinessDescription: { text: 'Poor', color: 'text-red-600' },
      };
    }

    const contentScore = calculateDetailedContentScore(report);
    const crawlabilityScore =
      (report.deterministicData as any)?.crawlability_analysis?.overallScore || 0;
    const totalAIReadinessScore = calculateTotalAIReadinessScore(report);
    const readinessDescription = getReadinessDescription(totalAIReadinessScore);

    return {
      contentScore,
      crawlabilityScore,
      totalAIReadinessScore,
      readinessDescription,
    };
  }, [report]);
}
