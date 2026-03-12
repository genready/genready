export interface ContentMetric {
  name: string;
  description: string;
  weight: number;
  calculate: (report: any) => number;
  excludeForHomepage?: boolean;
  excludeForPageTypes?: string[];
}

export interface ContentScoreResult {
  overall: number;
  breakdown: Record<string, number>;
  isHomepageOptimized: boolean;
}

export interface ReadinessDescription {
  text: string;
  color: string;
}

export const isHomepage = (url: string): boolean => {
  try {
    const parsed = new URL(url);
    const pathname = parsed.pathname.toLowerCase();

    if (
      pathname === "/" ||
      pathname === "" ||
      pathname === "/index.html" ||
      pathname === "/index.htm" ||
      pathname === "/index.php" ||
      pathname === "/home" ||
      pathname === "/home.html" ||
      pathname === "/default.html" ||
      pathname === "/default.htm" ||
      pathname === "/main.html" ||
      pathname === "/index"
    ) {
      return true;
    }

    const pathParts = pathname.split("/").filter((part) => part.length > 0);
    if (pathParts.length === 0) {
      return true;
    }

    if (pathParts.length === 1 && pathParts[0].length <= 3) {
      return true;
    }

    return false;
  } catch {
    return false;
  }
};

export const contentMetrics: ContentMetric[] = [
  {
    name: "Word Count",
    description: "Optimal content length for comprehensive coverage",
    weight: 0.6,
    calculate: (report) => {
      const wordCount =
        (report.deterministicData as any)?.helpful_content_signals
          ?.word_count || 0;

      if (wordCount === 0) return 1;
      if (wordCount < 300) return Math.max(1, Math.min(3, wordCount / 100));
      if (wordCount < 600) return 3 + (wordCount - 300) / 100;
      if (wordCount < 1500) return 6 + (wordCount - 600) / 300;
      if (wordCount < 3000) return 9 + (wordCount - 1500) / 1500;
      return Math.max(8, 10 - (wordCount - 3000) / 2000);
    },
  },
  {
    name: "Statistics",
    description: "Quantity and quality of data points and statistics",
    weight: 0.1,
    calculate: (report) => {
      try {
        const statsObj = report.aiPromptResults?.stats;
        if (!statsObj) return 1;

        // ── Three-tier visibility scoring ──────────────────────────────────
        // effectiveCount: full items count 1.0, low-visibility count 0.25, invisible 0.0
        // visibilityMultiplier: penalty when a high proportion is JS-only (invisible)
        //
        // Example: 3 full + 4 low + 5 invisible
        //   effectiveCount = 3 + (4×0.25) + 0 = 4.0
        //   invisibleRatio = 5/12 → multiplier = max(0.5, 1 - 0.42×0.5) = 0.79
        //   final score ≈ scoreByCount(4.0) × 0.79
        const breakdown = statsObj.visibilityBreakdown;
        let effectiveCount: number;
        let visibilityMultiplier: number;

        if (breakdown) {
          effectiveCount       = breakdown.effectiveCount       ?? breakdown.full ?? 0;
          visibilityMultiplier = breakdown.visibilityMultiplier ?? 1;
        } else {
          // Legacy data — fall back to cleanedCount (full-visibility only)
          const statsData = statsObj.result;
          if (!statsData) return 1;
          const parsed = typeof statsData === "string" ? JSON.parse(statsData) : statsData;
          const statistics = Array.isArray(parsed) ? parsed : parsed.statistics || [];
          effectiveCount = statistics.length;
          visibilityMultiplier = 1;
        }

        const scoreByCount = (n: number): number => {
          if (n <= 0)    return 1;
          if (n < 1)     return 1 + n * 4;       // partial credit for 0.25 items
          if (n === 1)   return 5;
          if (n <= 2)    return 5 + (n - 1) * 1.5;
          if (n <= 3)    return 6.5 + (n - 2) * 1.5;
          if (n <= 10)   return 8 + (n - 3) * 0.2;
          if (n <= 20)   return 9.4 + (n - 10) * 0.04;
          return Math.min(10, 9.8 + (n - 20) * 0.01);
        };

        return Math.max(1, Math.min(10, scoreByCount(effectiveCount) * visibilityMultiplier));
      } catch (e) {
        console.error("Error calculating statistics score:", e);
        return 1;
      }
    },
  },
  {
    name: "Quotes",
    description: "Relevant quotes and citations from the content",
    weight: 0.1,
    calculate: (report) => {
      try {
        const quotesObj = report.aiPromptResults?.quotes;
        if (!quotesObj) return 1;

        // ── Three-tier visibility scoring (same model as Statistics) ───────
        const breakdown = quotesObj.visibilityBreakdown;
        let effectiveCount: number;
        let visibilityMultiplier: number;

        if (breakdown) {
          effectiveCount       = breakdown.effectiveCount       ?? breakdown.full ?? 0;
          visibilityMultiplier = breakdown.visibilityMultiplier ?? 1;
        } else {
          // Legacy data
          const quotesData = quotesObj.result;
          if (!quotesData) return 1;
          const parsed = typeof quotesData === "string" ? JSON.parse(quotesData) : quotesData;
          const quotes = Array.isArray(parsed) ? parsed : parsed.quotes || [];
          effectiveCount = quotes.length;
          visibilityMultiplier = 1;
        }

        const scoreByCount = (n: number): number => {
          if (n <= 0)    return 1;
          if (n < 1)     return 1 + n * 4;
          if (n === 1)   return 5;
          if (n <= 2)    return 5 + (n - 1) * 1.5;
          if (n <= 3)    return 6.5 + (n - 2) * 1.5;
          if (n <= 8)    return 8 + (n - 3) * 0.25;
          if (n <= 15)   return 9.25 + (n - 8) * 0.08;
          return Math.min(10, 9.81 + (n - 15) * 0.02);
        };

        return Math.max(1, Math.min(10, scoreByCount(effectiveCount) * visibilityMultiplier));
      } catch (e) {
        console.error("Error calculating quotes score:", e);
        return 1;
      }
    },
  },
  {
    name: "Author",
    description: "Author information and credibility signals",
    weight: 0.1,
    excludeForHomepage: true,
    excludeForPageTypes: [
      'Product', 'CategoryPage', 'CollectionPage', 'SearchResultsPage',
      'ContactPage', 'CheckoutPage', 'HomePage', 'LandingPage',
      'LocalBusiness', 'Organization', 'FAQPage', 'Service',
      'SoftwareApplication', 'MobileApplication', 'WebApplication',
      'RealEstateListing', 'Vehicle', 'JobPosting', 'Event',
    ],
    calculate: (report) => {
      const hasAuthor =
        report.contentAuthor && report.contentAuthor.trim().length > 0;
      const authorBio =
        report.deterministicData?.authoritativeness_signals
          ?.author_bio_present || false;
      const contactInfo =
        report.deterministicData?.authoritativeness_signals
          ?.contact_info_present || false;
      const socialLinks =
        report.deterministicData?.authoritativeness_signals
          ?.social_media_links || 0;

      let score = 1;
      if (hasAuthor) score += 4;
      if (authorBio) score += 3;
      if (contactInfo) score += 2;
      if (socialLinks > 0) score += 1;

      return Math.min(10, score);
    },
  },
  {
    name: "Recency",
    description: "Content recency and timeliness",
    weight: 0.1,
    excludeForHomepage: true,
    calculate: (report) => {
      const publishedDate = report.contentPublishedDate;
      const lastUpdatedDate = report.contentLastUpdatedDate;

      let mostRecentDate = null;

      if (lastUpdatedDate) {
        try {
          const updated = new Date(lastUpdatedDate);
          if (!isNaN(updated.getTime())) {
            mostRecentDate = updated;
          }
        } catch {}
      }

      if (publishedDate && !mostRecentDate) {
        try {
          const published = new Date(publishedDate);
          if (!isNaN(published.getTime())) {
            mostRecentDate = published;
          }
        } catch {}
      } else if (publishedDate && mostRecentDate) {
        try {
          const published = new Date(publishedDate);
          if (!isNaN(published.getTime()) && published > mostRecentDate) {
            mostRecentDate = published;
          }
        } catch {}
      }

      if (!mostRecentDate) return 1;

      try {
        const now = new Date();
        const daysDiff = Math.floor(
          (now.getTime() - mostRecentDate.getTime()) / (1000 * 60 * 60 * 24),
        );

        if (daysDiff < 0) return 1;
        if (daysDiff <= 30) return 10;
        if (daysDiff <= 90) return 8.5;
        if (daysDiff <= 180) return 7;
        if (daysDiff <= 365) return 5;
        if (daysDiff <= 730) return 3;
        return 1;
      } catch {
        return 1;
      }
    },
  },
];

export const calculateDetailedContentScore = (
  report: any,
): ContentScoreResult => {
  const breakdown: Record<string, number> = {};
  let weightedSum = 0;
  let totalWeight = 0;

  const url = report.url || "";
  const isHomepageUrl = isHomepage(url);
  const pageType: string = (report.deterministicData as any)?.enhanced_schema_analysis?.likelyPageType || '';

  const isExcluded = (metric: ContentMetric): boolean => {
    if (isHomepageUrl && metric.excludeForHomepage) return true;
    if (pageType && metric.excludeForPageTypes?.includes(pageType)) return true;
    return false;
  };

  const activeMetrics = contentMetrics.filter((metric) => !isExcluded(metric));

  const activeTotalWeight = activeMetrics.reduce(
    (sum, metric) => sum + metric.weight,
    0,
  );

  activeMetrics.forEach((metric) => {
    const score = metric.calculate(report);
    breakdown[metric.name] = score;

    const adjustedWeight =
      activeTotalWeight > 0 ? metric.weight / activeTotalWeight : metric.weight;

    weightedSum += score * adjustedWeight;
    totalWeight += adjustedWeight;
  });

  // Mark excluded metrics with -1 so UI can show them as N/A
  contentMetrics.forEach((metric) => {
    if (isExcluded(metric)) {
      breakdown[metric.name] = -1;
    }
  });

  const overall = totalWeight > 0 ? weightedSum : 0;

  return { overall, breakdown, isHomepageOptimized: isHomepageUrl };
};

export const calculateAIContentScore = (llmData: any): number => {
  if (!llmData) return 0;
  const clarityScore = llmData.llm_clarity_assessment?.score || 0;
  const helpfulScore = llmData.llm_helpful_content_assessment?.score || 0;
  return (clarityScore + helpfulScore) / 2;
};

export const calculateToneAudienceAlignment = (report: any): number => {
  const aiResults = report.aiPromptResults as Record<string, any>;
  const toneAnalysis = aiResults?.tone_analysis;

  if (!toneAnalysis?.result) return 1.0;

  try {
    const parsedToneData =
      typeof toneAnalysis.result === "string"
        ? JSON.parse(toneAnalysis.result)
        : toneAnalysis.result;

    const toneData = parsedToneData.audience_tone_analysis || parsedToneData;
    const suitability = toneData?.suitability_assessment?.toLowerCase() || "";

    if (suitability.includes("excellent") || suitability.includes("perfect")) {
      return 1.2;
    } else if (
      suitability.includes("good") ||
      suitability.includes("suitable")
    ) {
      return 1.1;
    } else if (
      suitability.includes("fair") ||
      suitability.includes("moderate")
    ) {
      return 1.0;
    } else if (
      suitability.includes("poor") ||
      suitability.includes("mismatch")
    ) {
      return 0.85;
    }

    return 1.0;
  } catch (error) {
    return 1.0;
  }
};

export const calculateStructuralScore = (data: any): number => {
  if (!data?.structural_analysis) return 0;
  let score = 0;
  let maxScore = 0;

  maxScore += 30;
  if (data.structural_analysis.heading_structure?.h1_count === 1) score += 30;

  maxScore += 25;
  if (data.structural_analysis.heading_structure?.proper_hierarchy) score += 25;

  maxScore += 25;
  score +=
    ((data.structural_analysis.multimedia_analysis?.alt_text_coverage || 0) /
      100) *
    25;

  maxScore += 10;
  if ((data.structural_analysis.link_analysis?.internal_links || 0) > 0)
    score += 10;

  maxScore += 10;
  if ((data.structural_analysis.link_analysis?.external_links || 0) > 0)
    score += 10;

  return (score / maxScore) * 10;
};

export const calculateReadabilityScore = (data: any, report: any): number => {
  if (!data?.readability_metrics) return 0;

  const metrics = data.readability_metrics;
  let totalScore = 0;
  let weightSum = 0;

  const fleschScore = metrics.flesch_reading_ease || 0;
  const fleschNormalized = Math.min(10, Math.max(0, (fleschScore / 50) * 10));
  totalScore += fleschNormalized * 0.3;
  weightSum += 0.3;

  const passiveVoice = metrics.passive_voice_percentage || 0;
  const passiveScore = Math.max(0, 10 - (passiveVoice / 15) * 10);
  totalScore += passiveScore * 0.15;
  weightSum += 0.15;

  const avgSentenceLength = metrics.avg_sentence_length || 0;
  let sentenceLengthScore = 10;
  if (avgSentenceLength <= 18) {
    sentenceLengthScore = 10;
  } else if (avgSentenceLength <= 25) {
    sentenceLengthScore = 9;
  } else if (avgSentenceLength <= 30) {
    sentenceLengthScore = 8;
  } else if (avgSentenceLength <= 35) {
    sentenceLengthScore = 6;
  } else {
    sentenceLengthScore = Math.max(0, 4 - (avgSentenceLength - 35) / 10);
  }
  totalScore += sentenceLengthScore * 0.15;
  weightSum += 0.15;

  const complexWords = metrics.complex_words_percentage || 0;
  const complexWordsScore = Math.max(0, 10 - (complexWords / 35) * 10);
  totalScore += complexWordsScore * 0.15;
  weightSum += 0.15;

  const structuralScore = calculateStructuralScore(data);
  totalScore += structuralScore * 0.25;
  weightSum += 0.25;

  const baseScore = weightSum > 0 ? totalScore / weightSum : 0;

  const toneAlignmentMultiplier = calculateToneAudienceAlignment(report);
  const adjustedScore = baseScore * toneAlignmentMultiplier;

  return Math.min(10, adjustedScore);
};

export const calculateTotalAIReadinessScore = (report: any): number => {
  const crawlabilityAnalysis = (report.deterministicData as any)
    ?.crawlability_analysis;
  const crawlability = crawlabilityAnalysis?.overallScore || 0;
  const readability =
    calculateReadabilityScore(report.deterministicData, report) * 10;

  const contentScore = calculateDetailedContentScore(report).overall * 10;

  return Math.round(
    contentScore * (1/3) + readability * (1/3) + crawlability * (1/3),
  );
};

export interface CriticalCrawlabilityIssue {
  type: "https" | "robots" | "llmTxt";
  label: string;
  description: string;
}

export const getCriticalCrawlabilityIssues = (report: any): CriticalCrawlabilityIssue[] => {
  const issues: CriticalCrawlabilityIssue[] = [];
  const crawlabilityAnalysis = (report.deterministicData as any)?.crawlability_analysis;
  
  if (!crawlabilityAnalysis) return issues;

  if (crawlabilityAnalysis.httpsAnalysis?.status === "Fail") {
    issues.push({
      type: "https",
      label: "HTTPS Not Enabled",
      description: "Site is not using HTTPS, which prevents secure access by AI agents.",
    });
  }

  const blockedAgents = crawlabilityAnalysis.robotsAnalysis?.blockedGenerativeAgents || [];
  if (blockedAgents.length > 0) {
    issues.push({
      type: "robots",
      label: "Robots.txt Blocking AI Agents",
      description: `Your robots.txt blocks these AI agents: ${blockedAgents.join(", ")}`,
    });
  }

  if (crawlabilityAnalysis.llmTxtAnalysis?.blocksLLMs === true) {
    issues.push({
      type: "llmTxt",
      label: "LLM.txt Blocking Access",
      description: "Your llm.txt file is blocking LLM crawlers from accessing your content.",
    });
  }

  return issues;
};

export const getReadinessDescription = (
  score: number,
): ReadinessDescription => {
  if (score >= 80) return { text: "Pass", color: "text-emerald-600" };
  if (score >= 60) return { text: "Fair", color: "text-amber-600" };
  if (score >= 40) return { text: "Poor", color: "text-orange-600" };
  return { text: "Fail", color: "text-red-600" };
};
