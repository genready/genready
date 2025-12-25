import { useMemo } from "react";
import {
  calculateDetailedContentScore,
  calculateReadabilityScore,
  calculateTotalAIReadinessScore,
  getReadinessDescription,
  ContentScoreResult,
  ReadinessDescription,
} from "@/lib/scoring";

interface ReportScores {
  contentScore: ContentScoreResult;
  readabilityScore: number;
  crawlabilityScore: number;
  totalAIReadinessScore: number;
  readinessDescription: ReadinessDescription;
}

export function useReportScores(report: any): ReportScores {
  return useMemo(() => {
    if (!report) {
      return {
        contentScore: { overall: 0, breakdown: {}, isHomepageOptimized: false },
        readabilityScore: 0,
        crawlabilityScore: 0,
        totalAIReadinessScore: 0,
        readinessDescription: { text: "Fail", color: "text-red-600" },
      };
    }

    const contentScore = calculateDetailedContentScore(report);
    const readabilityScore = calculateReadabilityScore(
      report.deterministicData,
      report,
    );
    const crawlabilityScore =
      (report.deterministicData as any)?.crawlability_analysis?.overallScore ||
      0;
    const totalAIReadinessScore = calculateTotalAIReadinessScore(report);
    const readinessDescription = getReadinessDescription(totalAIReadinessScore);

    return {
      contentScore,
      readabilityScore,
      crawlabilityScore,
      totalAIReadinessScore,
      readinessDescription,
    };
  }, [report]);
}
