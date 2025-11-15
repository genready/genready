import { useParams, useLocation, Link } from "wouter";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { getAnalysisReport, analyzeUrl } from "@/lib/api";
import { ProgressTracker } from "@/components/progress-tracker";
import { AnalysisResults } from "@/components/analysis-results";
import { AIView } from "@/components/ai-view";
import { AIPromptResults } from "@/components/ai-prompt-results";
import { QuotesDisplay } from "@/components/quotes-display";
import { StatisticsDisplay } from "@/components/statistics-display";
import { ToneAnalysisDisplay } from "@/components/tone-analysis-display";
import { LoginButtons } from "@/components/login-buttons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { CircularProgress } from "@/components/ui/circular-progress";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  Search,
  Eye,
  User,
  Shield,
  ExternalLink,
  Maximize2,
  Home,
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/use-auth";
import { apiRequest, queryClient } from "@/lib/queryClient";

// Helper functions for calculating scores

// Content scoring metrics configuration - easily extensible
interface ContentMetric {
  name: string;
  description: string;
  weight: number; // Weight in the overall score (should sum to 1.0)
  calculate: (report: any) => number; // Returns a score between 0 and 10
  excludeForHomepage?: boolean; // Whether this metric should be excluded for homepage analysis
}

// Helper function to detect if a URL is a homepage
const isHomepage = (url: string): boolean => {
  try {
    const parsed = new URL(url);
    const pathname = parsed.pathname.toLowerCase();
    
    // Check for root path or common homepage patterns
    if (pathname === '/' || pathname === '' || pathname === '/index.html' || 
        pathname === '/index.htm' || pathname === '/index.php' || 
        pathname === '/home' || pathname === '/home.html' ||
        pathname === '/default.html' || pathname === '/default.htm' ||
        pathname === '/main.html' || pathname === '/index') {
      return true;
    }
    
    // Check if it's just the domain with no significant path
    const pathParts = pathname.split('/').filter(part => part.length > 0);
    if (pathParts.length === 0) {
      return true;
    }
    
    // Check for localized homepages like /en/, /fr/, /de/
    if (pathParts.length === 1 && pathParts[0].length <= 3) {
      return true;
    }
    
    return false;
  } catch {
    return false;
  }
};

const contentMetrics: ContentMetric[] = [
  {
    name: "Word Count",
    description: "Optimal content length for comprehensive coverage",
    weight: 0.2,
    calculate: (report) => {
      const wordCount =
        (report.deterministicData as any)?.helpful_content_signals
          ?.word_count || 0;

      // Score based on word count ranges optimized for AI readiness
      if (wordCount === 0) return 1;
      if (wordCount < 300) return Math.max(1, Math.min(3, wordCount / 100)); // Very short content
      if (wordCount < 600) return 3 + (wordCount - 300) / 100; // Short content
      if (wordCount < 1500) return 6 + (wordCount - 600) / 300; // Ideal range
      if (wordCount < 3000) return 9 + (wordCount - 1500) / 1500; // Long content
      return Math.max(8, 10 - (wordCount - 3000) / 2000); // Very long content (diminishing returns)
    },
  },
  {
    name: "Statistics",
    description: "Quantity and quality of data points and statistics",
    weight: 0.25,
    calculate: (report) => {
      try {
        const statsData = report.aiPromptResults?.stats?.result;
        if (!statsData) return 1;

        const parsed =
          typeof statsData === "string" ? JSON.parse(statsData) : statsData;
        // Handle both formats: array directly or object with statistics array
        const statistics = Array.isArray(parsed)
          ? parsed
          : parsed.statistics || [];
        const count = statistics.length;

        // Enhanced scoring with higher value for fewer statistics
        // 0 stats = 1 point (minimum score)
        // 1 stat = 5 points (significant value for having any data)
        // 2 stats = 6.5 points
        // 3 stats = 8 points
        // More stats = diminishing returns up to 10 points
        if (count === 0) return 1;
        if (count === 1) return 5;
        if (count === 2) return 6.5;
        if (count === 3) return 8;
        if (count <= 10) return 8 + (count - 3) * 0.2; // 8 to 9.4
        if (count <= 20) return 9.4 + (count - 10) * 0.04; // 9.4 to 9.8
        return Math.min(10, 9.8 + (count - 20) * 0.01); // 9.8 to 10
      } catch (e) {
        console.error("Error calculating statistics score:", e);
        return 1;
      }
    },
  },
  {
    name: "Quotes",
    description: "Relevant quotes and citations from the content",
    weight: 0.25,
    calculate: (report) => {
      try {
        const quotesData = report.aiPromptResults?.quotes?.result;
        if (!quotesData) return 1;

        const parsed =
          typeof quotesData === "string" ? JSON.parse(quotesData) : quotesData;
        // Handle both formats: array directly or object with quotes array
        const quotes = Array.isArray(parsed) ? parsed : parsed.quotes || [];
        const count = quotes.length;

        // Enhanced scoring with higher value for fewer quotes
        // 0 quotes = 1 point (minimum score)
        // 1 quote = 5 points (significant value for having any quote)
        // 2 quotes = 6.5 points
        // 3 quotes = 8 points
        // More quotes = diminishing returns up to 10 points
        if (count === 0) return 1;
        if (count === 1) return 5;
        if (count === 2) return 6.5;
        if (count === 3) return 8;
        if (count <= 8) return 8 + (count - 3) * 0.25; // 8 to 9.25
        if (count <= 15) return 9.25 + (count - 8) * 0.08; // 9.25 to 9.81
        return Math.min(10, 9.81 + (count - 15) * 0.02); // 9.81 to 10
      } catch (e) {
        console.error("Error calculating quotes score:", e);
        return 1;
      }
    },
  },
  {
    name: "Author",
    description: "Author information and credibility signals",
    weight: 0.15,
    excludeForHomepage: true, // Not relevant for homepage analysis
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

      let score = 1; // Minimum score
      if (hasAuthor) score += 4; // Having an author name is important
      if (authorBio) score += 3; // Author bio adds credibility
      if (contactInfo) score += 2; // Contact info adds trust
      if (socialLinks > 0) score += 1; // Social media presence

      return Math.min(10, score);
    },
  },
  {
    name: "Recency",
    description: "Content recency and timeliness",
    weight: 0.15,
    excludeForHomepage: true, // Not relevant for homepage analysis
    calculate: (report) => {
      const publishedDate = report.contentPublishedDate;
      const lastUpdatedDate = report.contentLastUpdatedDate;

      // Use the most recent date between published and last updated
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
        // Compare and use the more recent one
        try {
          const published = new Date(publishedDate);
          if (!isNaN(published.getTime()) && published > mostRecentDate) {
            mostRecentDate = published;
          }
        } catch {}
      }

      if (!mostRecentDate) return 1; // No valid date found

      try {
        const now = new Date();
        const daysDiff = Math.floor(
          (now.getTime() - mostRecentDate.getTime()) / (1000 * 60 * 60 * 24),
        );

        // Freshness scoring thresholds
        if (daysDiff < 0) return 1; // Future date, likely an error
        if (daysDiff <= 30) return 10; // 0-30 days: Fresh
        if (daysDiff <= 90) return 8.5; // 31-90 days: Recent
        if (daysDiff <= 180) return 7; // 91-180 days: Fairly Recent
        if (daysDiff <= 365) return 5; // 181-365 days: Slightly Aged
        if (daysDiff <= 730) return 3; // 1-2 years: Aging
        return 1; // 2+ years: Outdated
      } catch {
        return 1; // Invalid date format
      }
    },
  },
  // Future metrics can be added here:
  // { name: "Answerable Questions", weight: 0.10, calculate: (report) => {...} }
];

const calculateDetailedContentScore = (
  report: any,
): { overall: number; breakdown: Record<string, number>; isHomepageOptimized: boolean } => {
  const breakdown: Record<string, number> = {};
  let weightedSum = 0;
  let totalWeight = 0;
  
  // Determine if this is a homepage analysis
  const url = report.url || "";
  const isHomepageUrl = isHomepage(url);
  
  // Filter metrics based on whether this is a homepage
  const activeMetrics = contentMetrics.filter(metric => {
    if (isHomepageUrl && metric.excludeForHomepage) {
      // Skip author and recency for homepages
      return false;
    }
    return true;
  });
  
  // Calculate total weight of active metrics
  const activeTotalWeight = activeMetrics.reduce((sum, metric) => sum + metric.weight, 0);
  
  // Process active metrics and redistribute weights proportionally
  activeMetrics.forEach((metric) => {
    const score = metric.calculate(report);
    breakdown[metric.name] = score;
    
    // Redistribute weight proportionally
    const adjustedWeight = activeTotalWeight > 0 
      ? metric.weight / activeTotalWeight 
      : metric.weight;
      
    weightedSum += score * adjustedWeight;
    totalWeight += adjustedWeight;
  });
  
  // For excluded metrics, still show them in breakdown but with N/A indicator
  if (isHomepageUrl) {
    contentMetrics.forEach((metric) => {
      if (metric.excludeForHomepage) {
        breakdown[metric.name] = -1; // Special value to indicate N/A
      }
    });
  }

  const overall = totalWeight > 0 ? weightedSum : 0;

  return { overall, breakdown, isHomepageOptimized: isHomepageUrl };
};

const calculateAIContentScore = (llmData: any): number => {
  // Legacy function for backward compatibility
  if (!llmData) return 0;
  const clarityScore = llmData.llm_clarity_assessment?.score || 0;
  const eeatScore = llmData.llm_eeat_assessment?.overall_score || 0;
  const helpfulScore = llmData.llm_helpful_content_assessment?.score || 0;
  return (clarityScore + eeatScore + helpfulScore) / 3;
};

export const calculateToneAudienceAlignment = (report: any): number => {
  const aiResults = report.aiPromptResults as Record<string, any>;
  const toneAnalysis = aiResults?.tone_analysis;

  if (!toneAnalysis?.result) return 1.0; // Neutral multiplier if no tone analysis

  try {
    const parsedToneData =
      typeof toneAnalysis.result === "string"
        ? JSON.parse(toneAnalysis.result)
        : toneAnalysis.result;

    const toneData = parsedToneData.audience_tone_analysis || parsedToneData;
    const suitability = toneData?.suitability_assessment?.toLowerCase() || "";

    // Apply tone-audience alignment multiplier based on suitability assessment
    if (suitability.includes("excellent") || suitability.includes("perfect")) {
      return 1.2; // 20% boost for excellent tone-audience match
    } else if (
      suitability.includes("good") ||
      suitability.includes("suitable")
    ) {
      return 1.1; // 10% boost for good match
    } else if (
      suitability.includes("fair") ||
      suitability.includes("moderate")
    ) {
      return 1.0; // Neutral for fair match
    } else if (
      suitability.includes("poor") ||
      suitability.includes("mismatch")
    ) {
      return 0.85; // 15% penalty for poor tone-audience match
    }

    return 1.0; // Default neutral multiplier
  } catch (error) {
    return 1.0; // Fallback to neutral if parsing fails
  }
};

const calculateStructuralScore = (data: any): number => {
  if (!data?.structural_analysis) return 0;
  let score = 0;
  let maxScore = 0;

  // Proper H1 usage (30 points)
  maxScore += 30;
  if (data.structural_analysis.heading_structure?.h1_count === 1) score += 30;

  // Heading hierarchy (25 points)
  maxScore += 25;
  if (data.structural_analysis.heading_structure?.proper_hierarchy) score += 25;

  // Alt text coverage (25 points)
  maxScore += 25;
  score +=
    ((data.structural_analysis.multimedia_analysis?.alt_text_coverage || 0) /
      100) *
    25;

  // Has internal links (10 points)
  maxScore += 10;
  if ((data.structural_analysis.link_analysis?.internal_links || 0) > 0)
    score += 10;

  // Has external links (10 points)
  maxScore += 10;
  if ((data.structural_analysis.link_analysis?.external_links || 0) > 0)
    score += 10;

  return (score / maxScore) * 10; // Scale to 0-10
};

export const calculateReadabilityScore = (data: any, report: any): number => {
  if (!data?.readability_metrics) return 0;

  const metrics = data.readability_metrics;
  let totalScore = 0;
  let weightSum = 0;

  // Flesch Reading Ease (30% weight) - reduced from 40% to make room for structural
  const fleschScore = metrics.flesch_reading_ease || 0;
  const fleschNormalized = Math.min(10, Math.max(0, (fleschScore / 50) * 10));
  totalScore += fleschNormalized * 0.3;
  weightSum += 0.3;

  // Passive Voice (15% weight) - reduced from 20%
  const passiveVoice = metrics.passive_voice_percentage || 0;
  const passiveScore = Math.max(0, 10 - (passiveVoice / 15) * 10);
  totalScore += passiveScore * 0.15;
  weightSum += 0.15;

  // Average Sentence Length (15% weight) - reduced from 20%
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

  // Complex Words Percentage (15% weight) - reduced from 20%
  const complexWords = metrics.complex_words_percentage || 0;
  const complexWordsScore = Math.max(0, 10 - (complexWords / 35) * 10);
  totalScore += complexWordsScore * 0.15;
  weightSum += 0.15;

  // Structural Analysis (25% weight) - NEW: integrate structural analysis
  const structuralScore = calculateStructuralScore(data);
  totalScore += structuralScore * 0.25;
  weightSum += 0.25;

  // Calculate base readability score
  const baseScore = weightSum > 0 ? totalScore / weightSum : 0;

  // Apply tone-audience alignment weighting
  const toneAlignmentMultiplier = calculateToneAudienceAlignment(report);
  const adjustedScore = baseScore * toneAlignmentMultiplier;

  // Return final score, capped at 10
  return Math.min(10, adjustedScore);
};

const calculateTotalAIReadinessScore = (report: any): number => {
  const crawlabilityAnalysis = (report.deterministicData as any)
    ?.crawlability_analysis;
  const crawlability = crawlabilityAnalysis?.overallScore || 0;
  const readability =
    calculateReadabilityScore(report.deterministicData, report) * 10; // Scale to 0-100

  // Use the new detailed content scoring
  const contentScore = calculateDetailedContentScore(report).overall * 10;

  // Check if HTTPS is NOT implemented (only penalize if explicitly failed)
  const httpsBlocked = crawlabilityAnalysis?.httpsAnalysis?.status === "Fail";

  // Check if LLM bots are explicitly blocked in robots.txt or llm.txt
  // Only check blockedGenerativeAgents array, not the overall robots status
  const robotsBlocked =
    (crawlabilityAnalysis?.robotsAnalysis?.blockedGenerativeAgents?.length ||
      0) > 0;
  const llmTxtBlocked =
    crawlabilityAnalysis?.llmTxtAnalysis?.blocksLLMs === true;

  // If HTTPS is explicitly not implemented OR LLMs are explicitly blocked, significantly reduce the score
  if (httpsBlocked || robotsBlocked || llmTxtBlocked) {
    // Apply heavy penalty - reduce total score by 70%
    const baseScore =
      contentScore * 0.75 + readability * 0.15 + crawlability * 0.1;
    return Math.round(baseScore * 0.3); // Apply 70% penalty
  }

  // If LLMs can access and crawl the page, use the optimized weights
  // Content Analysis 75%, Readability 15%, Crawlability 10%
  return Math.round(
    contentScore * 0.75 + readability * 0.15 + crawlability * 0.1,
  );
};

const getReadinessDescription = (
  score: number,
): { text: string; color: string } => {
  if (score >= 80) return { text: "Pass", color: "text-emerald-600" };
  if (score >= 60) return { text: "Fair", color: "text-amber-600" };
  if (score >= 40) return { text: "Poor", color: "text-orange-600" };
  return { text: "Fail", color: "text-red-600" };
};

export default function Report() {
  const { jobId } = useParams();
  const [urlInput, setUrlInput] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [aiPromptPositions, setAiPromptPositions] = useState<
    Record<string, string>
  >({});
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const { isAuthenticated, isAdmin } = useAuth();

  const {
    data: report,
    isLoading,
    refetch,
  } = useQuery({
    queryKey: ["/api/report", jobId],
    queryFn: () => getAnalysisReport(jobId!),
    enabled: !!jobId,
    refetchInterval: (data) => {
      // Poll every 3 seconds if still processing
      return data &&
        ((data as any).status === "complete" ||
          (data as any).status === "failed")
        ? false
        : 3000;
    },
  });

  // Initialize AI prompt positions from the report
  useEffect(() => {
    if (report?.aiPromptPositions) {
      setAiPromptPositions(report.aiPromptPositions as Record<string, string>);
    }
  }, [report?.aiPromptPositions]);

  // Mutation to save AI prompt positions
  const updatePositions = useMutation({
    mutationFn: async (positions: Record<string, string>) => {
      return apiRequest(`/api/report/${jobId}/positions`, "PATCH", positions);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/report", jobId] });
      toast({
        title: "Positions Updated",
        description: "AI prompt positions have been saved.",
      });
    },
    onError: () => {
      toast({
        title: "Update Failed",
        description: "Failed to save positions. Please try again.",
        variant: "destructive",
      });
    },
  });

  const handlePositionChange = (promptName: string, position: string) => {
    const newPositions = { ...aiPromptPositions, [promptName]: position };
    setAiPromptPositions(newPositions);
    updatePositions.mutate(newPositions);
  };

  const handleAnalyze = async () => {
    const url = urlInput || (report as any)?.url;
    if (!url?.trim()) {
      toast({
        title: "Invalid URL",
        description: "Please enter a valid URL to analyze.",
        variant: "destructive",
      });
      return;
    }

    let processedUrl = url.trim();
    if (
      !processedUrl.startsWith("http://") &&
      !processedUrl.startsWith("https://")
    ) {
      processedUrl = "https://" + processedUrl;
    }

    try {
      new URL(processedUrl);
    } catch {
      toast({
        title: "Invalid URL",
        description: "Please enter a valid URL.",
        variant: "destructive",
      });
      return;
    }

    setIsAnalyzing(true);

    try {
      const response = await analyzeUrl(processedUrl);
      toast({
        title: "Analysis Started",
        description: `New analysis started for ${processedUrl}`,
      });
      setLocation(`/report/${response.jobId}`);
    } catch (error) {
      toast({
        title: "Analysis Failed",
        description: "Failed to start analysis. Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsAnalyzing(false);
    }
  };

  useEffect(() => {
    if ((report as any)?.status === "complete") {
      // Stop polling when complete
      refetch();
    }
  }, [(report as any)?.status, refetch]);

  if (isLoading || !report) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary mx-auto mb-4"></div>
          <p className="text-slate-600">Loading analysis report...</p>
          {!isAuthenticated && (
            <div className="mt-6">
              <p className="text-sm text-slate-500 mb-3">Sign in to save and manage your analyses</p>
              <LoginButtons />
            </div>
          )}
        </div>
      </div>
    );
  }

  const isComplete = (report as any).status === "complete";
  const isFailed = (report as any).status === "failed";

  // Helper function to render AI prompt results for specific positions
  const renderAIPromptResults = (position: string) => {
    if (!report?.aiPromptResults) return null;

    // Filter prompts that should be shown at this position
    const promptsForPosition = Object.entries(
      report.aiPromptResults as Record<string, any>,
    ).filter(
      ([name]) => (aiPromptPositions[name] || "after-scores") === position,
    );

    if (promptsForPosition.length === 0) return null;

    const filteredResults = Object.fromEntries(promptsForPosition);

    return (
      <div className="mb-8">
        <AIPromptResults results={filteredResults} />
      </div>
    );
  };

  // Helper function to render Content section with specific AI insights
  const renderContentSection = () => {
    const contentScoreData = calculateDetailedContentScore(report);
    const contentPrompts = ["semantic_summary", "quotes", "stats"];
    const aiResults = (report?.aiPromptResults as Record<string, any>) || {};
    const wordCount =
      (report.deterministicData as any)?.helpful_content_signals?.word_count ||
      0;

    // Filter to only show content-related prompts that have results
    const availableContentPrompts = contentPrompts.filter(
      (promptName) =>
        aiResults[promptName]?.result || aiResults[promptName]?.error,
    );

    // Helper function to get metric feedback
    const getMetricFeedback = (
      metricName: string,
      score: number,
      count?: number | null,
    ) => {
      const percentage = score * 10;

      if (metricName === "Word Count") {
        if (wordCount < 300) {
          return {
            status: "critical",
            message: `Your page has ${wordCount} words, which is significantly below the recommended minimum of 600-1500 words.`,
            recommendation:
              "AI search engines favor comprehensive content. Consider expanding your content to at least 600 words to improve discoverability.",
            impact:
              "Low word count severely decreases chances of AI web result inclusion.",
          };
        } else if (wordCount < 600) {
          return {
            status: "warning",
            message: `Your page has ${wordCount} words, which is below the optimal range.`,
            recommendation:
              "Aim for 600-1500 words for better AI search visibility. Add more detailed explanations, examples, or related information.",
            impact: "Moderate word count may limit AI search inclusion.",
          };
        } else if (wordCount <= 1500) {
          return {
            status: "good",
            message: `Your page has ${wordCount} words, which is within the optimal range.`,
            recommendation:
              "Your content length is ideal for AI search engines. Maintain this comprehensive coverage.",
            impact: "Optimal length maximizes AI search visibility.",
          };
        } else if (wordCount <= 3000) {
          return {
            status: "good",
            message: `Your page has ${wordCount} words, providing comprehensive coverage.`,
            recommendation:
              "Your content is thorough. Ensure it remains focused and well-structured.",
            impact: "Comprehensive content with good AI search potential.",
          };
        } else {
          return {
            status: "warning",
            message: `Your page has ${wordCount} words, which may be too lengthy.`,
            recommendation:
              "Consider breaking this into multiple focused pages for better user experience and AI processing.",
            impact: "Very long content may dilute topic focus.",
          };
        }
      } else if (metricName === "Statistics") {
        if (count === 0) {
          return {
            status: "critical",
            message: "Found 0 statistics on your page.",
            recommendation:
              "Add at least 1-3 relevant statistics, percentages, or data points. AI systems prioritize fact-based content.",
            impact:
              "Missing statistics significantly reduces AI citation likelihood.",
          };
        } else if (count === 1) {
          return {
            status: "warning",
            message: `Found ${count} statistic on your page.`,
            recommendation:
              "Having any statistics significantly improves AI citations. Consider adding 1-2 more for optimal results.",
            impact: "Statistics provide baseline credibility for AI systems.",
          };
        } else if (count && count <= 3) {
          return {
            status: "good",
            message: `Found ${count} statistics on your page.`,
            recommendation:
              "Good statistical coverage. This enhances your content's credibility for AI systems.",
            impact:
              "Strong statistical backing increases AI citation probability.",
          };
        } else if (count && count > 3) {
          return {
            status: "excellent",
            message: `Found ${count} statistics on your page.`,
            recommendation:
              "Excellent data-driven content. Your statistics provide strong factual backing for AI systems.",
            impact:
              "Rich statistical content maximizes AI reference potential.",
          };
        }
      } else if (metricName === "Quotes") {
        if (count === 0) {
          return {
            status: "warning",
            message:
              "Found 0 quotes. Adding quotes will significantly improve your chances of being cited by AI search queries.",
            recommendation:
              "Consider adding 1-3 relevant expert quotes or citations to enhance authority and trustworthiness.",
            impact: "Quotes provide authority signals for AI evaluation.",
          };
        } else if (count && count <= 3) {
          return {
            status: "good",
            message: `Found ${count} quote${count > 1 ? "s" : ""} on your page.`,
            recommendation:
              "Good use of quotes for authority. Quality matters more than quantity.",
            impact: "Quotes enhance content credibility for AI systems.",
          };
        } else if (count && count > 3) {
          return {
            status: "good",
            message: `Found ${count} quotes on your page.`,
            recommendation:
              "Ensure quotes are relevant and from authoritative sources. Quality trumps quantity.",
            impact: "Multiple quotes provide strong authority signals.",
          };
        }
      } else if (metricName === "Author") {
        const hasAuthor =
          report.contentAuthor && report.contentAuthor.trim().length > 0;
        if (!hasAuthor) {
          return {
            status: "critical",
            message: "No author information found on your page.",
            recommendation:
              "Add author name, bio, and credentials. AI systems strongly favor content with clear authorship.",
            impact:
              "Missing authorship significantly reduces trust signals for AI.",
          };
        } else if (percentage < 70) {
          return {
            status: "warning",
            message: `Author found: ${report.contentAuthor}.`,
            recommendation:
              "Enhance author credibility by adding bio, expertise details, and social/professional links.",
            impact: "Basic author information provides minimal trust signals.",
          };
        } else {
          return {
            status: "good",
            message: `Author: ${report.contentAuthor}.`,
            recommendation:
              "Strong author presence with credentials. This builds trust with AI systems.",
            impact:
              "Existing author information maximizes AI search engine trust signals.",
          };
        }
      } else if (metricName === "Recency") {
        const publishedDate = report?.contentPublishedDate;
        const lastUpdatedDate = report?.contentLastUpdatedDate;
        const mostRecentDate = lastUpdatedDate || publishedDate;

        if (!mostRecentDate) {
          return {
            status: "critical",
            message: "No publication or update date found on your page.",
            recommendation:
              "Add publication and last updated dates. AI systems prioritize timestamped content.",
            impact: "Missing dates prevent freshness evaluation by AI.",
          };
        } else {
          const daysDiff = Math.floor(
            (new Date().getTime() - new Date(mostRecentDate).getTime()) /
              (1000 * 60 * 60 * 24),
          );
          const formattedDate = new Date(mostRecentDate).toLocaleDateString("en-US", {
            year: "numeric",
            month: "long",
            day: "numeric",
          });
          
          const label = lastUpdatedDate ? "Last Updated:" : "Last Created:";
          const action = lastUpdatedDate ? "updated" : "created";
          
          // 0-30 days: Fresh
          if (daysDiff <= 30) {
            return {
              status: "excellent",
              message: `${label} ${formattedDate} (${action} ${daysDiff} days ago).`,
              recommendation:
                "Excellent freshness! Continue regular updates to maintain this status.",
              impact: "Fresh content gets highest priority in AI search results.",
            };
          } 
          // 31-90 days: Recent
          else if (daysDiff <= 90) {
            return {
              status: "excellent",
              message: `${label} ${formattedDate} (${action} ${daysDiff} days ago).`,
              recommendation:
                "Good content freshness. Regular updates will help maintain AI visibility.",
              impact: "Recent content performs well in AI search results.",
            };
          } 
          // 91-180 days: Fairly Recent
          else if (daysDiff <= 180) {
            return {
              status: "good",
              message: `${label} ${formattedDate} (${action} ${daysDiff} days ago).`,
              recommendation:
                "Content is still relevant. Consider updating if new information is available.",
              impact: "Fairly recent content maintains good AI visibility.",
            };
          } 
          // 181-365 days: Slightly Aged
          else if (daysDiff <= 365) {
            return {
              status: "good",
              message: `${label} ${formattedDate} (${action} ${daysDiff} days ago).`,
              recommendation:
                "Content is approaching one year old. Update soon to maintain relevance.",
              impact: "Slightly aged content may start losing AI search priority.",
            };
          } 
          // 1-2 years: Aging
          else if (daysDiff <= 730) {
            return {
              status: "warning",
              message: `${label} ${formattedDate} (${action} ${daysDiff} days ago).`,
              recommendation:
                "Content needs updating. Add current information to improve AI relevance.",
              impact: "Aging content is deprioritized by AI systems.",
            };
          } 
          // 2+ years: Outdated
          else {
            return {
              status: "critical",
              message: `${label} ${formattedDate} (${action} ${daysDiff} days ago).`,
              recommendation:
                "Content is severely outdated. Major update needed for AI consideration.",
              impact: "Outdated content rarely appears in AI results.",
            };
          }
        }
      }

      return null;
    };

    return (
      <Card className="mb-8">
        <CardContent className="p-4 sm:p-6 bg-white">
          <div className="space-y-2 mb-2">
            <div className="flex items-center justify-between">
              <h3 className="text-base sm:text-lg font-semibold text-slate-900">
                Content Analysis
              </h3>
              <CircularProgress
                value={contentScoreData.overall * 10}
                label=""
                color={
                  contentScoreData.overall * 10 >= 90
                    ? "emerald"
                    : contentScoreData.overall * 10 >= 50
                      ? "amber"
                      : "red"
                }
                size="sm"
              />
            </div>
            {contentScoreData.isHomepageOptimized && (
              <div className="flex items-center gap-1.5 px-2 py-1 bg-blue-50 text-blue-700 rounded-md w-fit">
                <Home className="w-3.5 h-3.5" />
                <span className="text-xs font-medium">Homepage Optimized</span>
              </div>
            )}
          </div>
          <p className="text-xs sm:text-sm text-slate-600 mb-4 sm:mb-6">
            How AI search engines understand your web page content
          </p>

          {/* Content Metrics - Individual Cards */}
          <div className="space-y-3 sm:space-y-4">
            {contentMetrics
              .filter((metric) => {
                const score = contentScoreData.breakdown[metric.name] || 0;
                const isExcluded = score === -1;
                // Hide excluded metrics completely for homepages
                return !isExcluded;
              })
              .map((metric) => {
              const score = contentScoreData.breakdown[metric.name] || 0;
              const isExcluded = score === -1; // Check if metric is excluded for homepage
              const percentage = isExcluded ? 0 : score * 10;

              // Get actual counts for statistics and quotes
              let count: number | null = null;
              let statisticsList: any[] = [];
              let quotesList: any[] = [];

              if (metric.name === "Statistics") {
                try {
                  const statsData = (report?.aiPromptResults as any)?.stats
                    ?.result;
                  if (statsData) {
                    const parsed =
                      typeof statsData === "string"
                        ? JSON.parse(statsData)
                        : statsData;
                    statisticsList = Array.isArray(parsed)
                      ? parsed
                      : parsed.statistics || [];
                    count = statisticsList.length;
                  } else {
                    // Ensure count is 0 when no stats data is available
                    count = 0;
                    statisticsList = [];
                  }
                } catch {
                  // Ensure count is 0 when parsing fails
                  count = 0;
                  statisticsList = [];
                }
              } else if (metric.name === "Quotes") {
                try {
                  const quotesData = (report?.aiPromptResults as any)?.quotes
                    ?.result;
                  if (quotesData) {
                    const parsed =
                      typeof quotesData === "string"
                        ? JSON.parse(quotesData)
                        : quotesData;
                    quotesList = Array.isArray(parsed)
                      ? parsed
                      : parsed.quotes || [];
                    count = quotesList.length;
                  } else {
                    // Ensure count is 0 when no quotes data is available
                    count = 0;
                    quotesList = [];
                  }
                } catch {
                  // Ensure count is 0 when parsing fails
                  count = 0;
                  quotesList = [];
                }
              }

              const feedback = isExcluded ? null : getMetricFeedback(metric.name, score, count);

              return (
                <Card key={metric.name} className="overflow-hidden">
                  <CardContent className="p-0">
                    {/* Metric Header with Score */}
                    <div
                      className={`flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-0 p-3 sm:p-4 ${isExcluded ? 'bg-gray-50' : 'bg-white'}`}
                      data-testid={`row-metric-${metric.name.toLowerCase().replace(/\s+/g, "-")}`}
                    >
                      {/* Left side: Name + Status Badge */}
                      <div className="flex items-center gap-2 sm:gap-3">
                        <h4 className={`text-sm sm:text-base font-medium ${isExcluded ? 'text-slate-500' : 'text-slate-900'}`}>
                          {metric.name}
                        </h4>
                        <Badge
                          variant="secondary"
                          className={`text-xs ${
                            isExcluded
                              ? "bg-gray-100 text-gray-500"
                              : feedback?.status === "excellent"
                              ? "bg-emerald-100 text-emerald-700"
                              : feedback?.status === "good"
                                ? "bg-green-100 text-green-700"
                                : feedback?.status === "warning"
                                  ? "bg-amber-100 text-amber-700"
                                  : feedback?.status === "critical"
                                    ? "bg-red-100 text-red-700"
                                    : "bg-amber-100 text-amber-700"
                          }`}
                          data-testid={`badge-metric-${metric.name.toLowerCase().replace(/\s+/g, "-")}`}
                        >
                          {isExcluded
                            ? "N/A - Homepage"
                            : feedback?.status === "excellent"
                            ? "Excellent"
                            : feedback?.status === "good"
                              ? "Good"
                              : feedback?.status === "warning"
                                ? "Needs Work"
                                : feedback?.status === "critical"
                                  ? "Critical"
                                  : "Needs Work"}
                        </Badge>
                      </div>

                      {/* Right side: Progress bar + Score */}
                      <div className="flex items-center gap-2 sm:gap-3">
                        {isExcluded ? (
                          <span className="text-xs sm:text-sm text-slate-400">
                            Not applicable for homepage analysis
                          </span>
                        ) : (
                          <>
                            <Progress
                              value={percentage}
                              className="w-24 sm:w-32 h-2"
                              data-testid={`progress-metric-${metric.name.toLowerCase().replace(/\s+/g, "-")}`}
                            />
                            <span
                              className="text-sm sm:text-base font-semibold text-slate-900 min-w-[3rem] sm:min-w-[3.5rem] text-right"
                              data-testid={`text-score-${metric.name.toLowerCase().replace(/\s+/g, "-")}`}
                            >
                              {score.toFixed(1)}/10
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Details Section */}
                    {isExcluded ? (
                      <div className="px-3 sm:px-4 pb-3 sm:pb-4 pt-2 sm:pt-3 bg-gray-50/50 border-t border-gray-100">
                        <p className="text-xs sm:text-sm text-slate-500">
                          {metric.name === "Author" 
                            ? "Author information is not evaluated for homepages as they typically represent organizations rather than individual authors."
                            : "Content recency is not evaluated for homepages as they serve as permanent landing pages that don't require frequent updates."}
                        </p>
                      </div>
                    ) : feedback && (
                      <div className="px-3 sm:px-4 pb-3 sm:pb-4 pt-2 sm:pt-3 bg-slate-50/50 border-t border-slate-100">
                        <div className="space-y-2 sm:space-y-3">
                          {/* Current Status and Impact */}
                          <div>
                            <p className="text-xs sm:text-sm text-slate-700">
                              {feedback.message} {feedback.impact}
                            </p>
                          </div>

                          {/* Show statistics section only when statistics exist */}
                          {metric.name === "Statistics" &&
                            statisticsList.length > 0 && (
                              <div className="mt-3 pt-3 border-t border-slate-200">
                                <p className="text-sm font-medium text-slate-700 mb-2">
                                  Found Statistics:
                                </p>
                                <ul className="space-y-1">
                                  {statisticsList
                                    .slice(0, 5)
                                    .map((stat, idx) => {
                                      const statText =
                                        stat.statistic ||
                                        stat.name ||
                                        stat.label ||
                                        stat.metric ||
                                        (typeof stat === "string"
                                          ? stat
                                          : JSON.stringify(stat));
                                      const contextText = stat.context || "";
                                      return (
                                        <li
                                          key={idx}
                                          className="text-sm text-slate-600 flex items-start"
                                        >
                                          <span className="text-blue-500 mr-2">
                                            •
                                          </span>
                                          <span className="flex-1">
                                            {contextText ? (
                                              <span>{contextText}</span>
                                            ) : (
                                              <span className="font-semibold">
                                                {statText}
                                              </span>
                                            )}
                                          </span>
                                        </li>
                                      );
                                    })}
                                  {statisticsList.length > 5 && (
                                    <li className="text-sm text-slate-500 italic">
                                      ...and {statisticsList.length - 5} more
                                    </li>
                                  )}
                                </ul>
                              </div>
                            )}

                          {/* Show quotes section only when quotes exist */}
                          {metric.name === "Quotes" &&
                            quotesList.length > 0 && (
                              <div className="mt-3 pt-3 border-t border-slate-200">
                                <p className="text-sm font-medium text-slate-700 mb-2">
                                  Found Quotes:
                                </p>
                                <ul className="space-y-2">
                                  {quotesList.slice(0, 3).map((quote, idx) => {
                                    const quoteText =
                                      quote.quote ||
                                      quote.text ||
                                      quote.quote_text ||
                                      quote.content ||
                                      (typeof quote === "string" ? quote : "");
                                    const author =
                                      quote.author || quote.attributed_to || "";
                                    return quoteText ? (
                                      <li
                                        key={idx}
                                        className="text-sm text-slate-600 border-l-2 border-slate-300 pl-3"
                                      >
                                        <p className="italic">
                                          "{quoteText.substring(0, 100)}
                                          {quoteText.length > 100 ? "..." : ""}"
                                        </p>
                                        {author && (
                                          <p className="text-xs text-slate-500 mt-1">
                                            — {author}
                                          </p>
                                        )}
                                      </li>
                                    ) : null;
                                  })}
                                  {quotesList.length > 3 && (
                                    <li className="text-sm text-slate-500 italic">
                                      ...and {quotesList.length - 3} more
                                    </li>
                                  )}
                                </ul>
                              </div>
                            )}
                        </div>
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </CardContent>
      </Card>
    );
  };

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Header */}
      <header className="bg-white shadow-sm border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16">
            <Link href="/" className="flex items-center space-x-3 hover:opacity-80 transition-opacity">
              <div className="w-8 h-8 bg-gradient-to-br from-primary to-violet-600 rounded-lg flex items-center justify-center">
                <svg
                  className="w-4 h-4 text-white"
                  fill="currentColor"
                  viewBox="0 0 20 20"
                >
                  <path
                    fillRule="evenodd"
                    d="M18 8a6 6 0 01-7.743 5.743L10 14l-1 1-1 1H6v2H2v-4l4.257-4.257A6 6 0 1118 8zm-6-4a1 1 0 100 2 2 2 0 012 2 1 1 0 102 0 4 4 0 00-4-4z"
                    clipRule="evenodd"
                  />
                </svg>
              </div>
              <div>
                <h1 className="text-xl font-bold text-slate-900">
                  Generative Readiness
                </h1>
                <p className="text-xs text-slate-500">
                  AI Website Analysis Tool
                </p>
              </div>
            </Link>
            <nav className="hidden md:flex items-center space-x-6">
              <Link
                href="/"
                className="text-slate-600 hover:text-slate-900 font-medium"
              >
                New Analysis
              </Link>
              {isAdmin && (
                <Link
                  href="/admin"
                  className="text-slate-600 hover:text-slate-900 font-medium flex items-center space-x-1"
                >
                  <Shield className="w-4 h-4" />
                  <span>Admin</span>
                </Link>
              )}
            </nav>
          </div>
        </div>
      </header>
      <main className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-8">
        {isFailed ? (
          <div className="max-w-2xl mx-auto text-center">
            <div className="bg-red-50 border border-red-200 rounded-lg p-8">
              <div className="text-red-600 mb-4">
                <svg
                  className="w-12 h-12 mx-auto"
                  fill="currentColor"
                  viewBox="0 0 20 20"
                >
                  <path
                    fillRule="evenodd"
                    d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z"
                    clipRule="evenodd"
                  />
                </svg>
              </div>
              <h2 className="text-xl font-semibold text-red-900 mb-2">
                Analysis Failed
              </h2>
              <p className="text-red-700 mb-4">
                We encountered an error while analyzing your website. Please try
                again.
              </p>
              <Button asChild>
                <a href="/">Start New Analysis</a>
              </Button>
            </div>
          </div>
        ) : isComplete ? (
          <>
            {/* Render AI prompts at top position */}
            {renderAIPromptResults("top")}

            {/* New Header Design */}
            <div className="bg-white rounded-lg border border-slate-200 p-6 mb-8">
              {/* Timestamp */}
              <div className="mb-4">
                <h3 className="text-sm font-medium text-slate-600">
                  Report from{" "}
                  {report.createdAt
                    ? new Date(report.createdAt).toLocaleDateString("en-US", {
                        year: "numeric",
                        month: "short",
                        day: "numeric",
                      })
                    : "Unknown"}
                  ,{" "}
                  {report.createdAt
                    ? new Date(report.createdAt).toLocaleTimeString("en-US", {
                        hour: "2-digit",
                        minute: "2-digit",
                        second: "2-digit",
                        hour12: true,
                      })
                    : "Unknown"}
                </h3>
              </div>

              {/* URL Input and Analyze Button */}
              <div className="flex gap-3 mb-6">
                <Input
                  value={urlInput !== null ? urlInput : report.url}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder="Enter website URL..."
                  className="flex-1"
                  disabled={isAnalyzing}
                />
                <Button
                  onClick={handleAnalyze}
                  className="px-6"
                  disabled={isAnalyzing}
                >
                  {isAnalyzing ? (
                    <>
                      <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white mr-2"></div>
                      <span>Analyzing...</span>
                    </>
                  ) : (
                    <>
                      <Search className="w-4 h-4 mr-2" />
                      <span>Analyze</span>
                    </>
                  )}
                </Button>
              </div>
            </div>

            {/* Login prompt for unauthenticated users */}
            {!isAuthenticated && (
              <Card className="mb-8 bg-gradient-to-r from-blue-50 to-violet-50 border-blue-200">
                <CardContent className="p-6 text-center">
                  <h3 className="text-lg font-semibold text-slate-900 mb-2">Save Your Analysis</h3>
                  <p className="text-sm text-slate-600 mb-4">Sign in to save this analysis and access it anytime, or create an account to unlock more features.</p>
                  <LoginButtons />
                </CardContent>
              </Card>
            )}

            {/* AI Readiness Score and Screenshot Card */}
            <Card className="mb-8">
              <CardContent className="p-6">
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  {/* Left side - AI Readiness Score */}
                  <div className="flex flex-col">
                    <h3 className="text-lg font-semibold text-slate-900 mb-4">
                      AI Readiness Score:{" "}
                      <span
                        className={
                          getReadinessDescription(
                            calculateTotalAIReadinessScore(report),
                          ).color
                        }
                      >
                        {
                          getReadinessDescription(
                            calculateTotalAIReadinessScore(report),
                          ).text
                        }
                      </span>
                    </h3>
                    <div className="text-center">
                      <div className="flex justify-center mb-4">
                        <CircularProgress
                          value={calculateTotalAIReadinessScore(report)}
                          label={calculateTotalAIReadinessScore(
                            report,
                          ).toString()}
                          color={
                            calculateTotalAIReadinessScore(report) >= 90
                              ? "emerald"
                              : calculateTotalAIReadinessScore(report) >= 50
                                ? "amber"
                                : "red"
                          }
                          size="xl"
                          showLabel={false}
                        />
                      </div>
                      {/* Score Legend */}
                      <div className="flex justify-center mt-[30px] mb-[30px]">
                        <div className="flex items-center space-x-6 text-xs mt-[0px] mb-[0px]">
                          <div className="flex items-center space-x-1">
                            <div
                              className="w-3 h-3 rounded-full"
                              style={{ backgroundColor: "#ff4e43" }}
                            ></div>
                            <span className="text-slate-600">0-49</span>
                          </div>
                          <div className="flex items-center space-x-1">
                            <div
                              className="w-3 h-3 rounded-full"
                              style={{ backgroundColor: "#ffa400" }}
                            ></div>
                            <span className="text-slate-600">50-89</span>
                          </div>
                          <div className="flex items-center space-x-1">
                            <div
                              className="w-3 h-3 rounded-full"
                              style={{ backgroundColor: "#0cce6a" }}
                            ></div>
                            <span className="text-slate-600">90-100</span>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Individual Score Breakdown */}
                    <div className="mt-6 pt-6 border-t border-slate-200">
                      <div className="flex justify-between items-center gap-4">
                        {/* Content Analysis Score */}
                        <div className="flex-1 text-center">
                          <CircularProgress
                            value={
                              calculateDetailedContentScore(report).overall * 10
                            }
                            label=""
                            color={
                              calculateDetailedContentScore(report).overall *
                                10 >=
                              90
                                ? "emerald"
                                : calculateDetailedContentScore(report)
                                      .overall *
                                      10 >=
                                    50
                                  ? "amber"
                                  : "red"
                            }
                            size="sm"
                            showLabel={false}
                          />
                          <p className="mt-2 text-xs font-medium text-slate-700">
                            Content
                          </p>
                        </div>

                        {/* Readability Score */}
                        <div className="flex-1 text-center">
                          <CircularProgress
                            value={
                              calculateReadabilityScore(
                                report.deterministicData,
                                report,
                              ) * 10
                            }
                            label=""
                            color={
                              calculateReadabilityScore(
                                report.deterministicData,
                                report,
                              ) *
                                10 >=
                              90
                                ? "emerald"
                                : calculateReadabilityScore(
                                      report.deterministicData,
                                      report,
                                    ) *
                                      10 >=
                                    50
                                  ? "amber"
                                  : "red"
                            }
                            size="sm"
                            showLabel={false}
                          />
                          <p className="mt-2 text-xs font-medium text-slate-700">
                            Readability
                          </p>
                        </div>

                        {/* Crawlability Score */}
                        <div className="flex-1 text-center">
                          <CircularProgress
                            value={
                              (report.deterministicData as any)
                                ?.crawlability_analysis?.overallScore || 0
                            }
                            label=""
                            color={
                              ((report.deterministicData as any)
                                ?.crawlability_analysis?.overallScore || 0) >=
                              90
                                ? "emerald"
                                : ((report.deterministicData as any)
                                      ?.crawlability_analysis?.overallScore ||
                                      0) >= 50
                                  ? "amber"
                                  : "red"
                            }
                            size="sm"
                            showLabel={false}
                          />
                          <p className="mt-2 text-xs font-medium text-slate-700">
                            Crawlability
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Right side - Screenshot */}
                  <div className="flex flex-col">
                    <h3 className="text-lg font-semibold text-slate-900 mb-4">
                      Website Screenshot
                    </h3>
                    <div
                      className="border border-slate-200 rounded-lg overflow-hidden bg-slate-50"
                      style={{ height: "400px" }}
                    >
                      {report.screenshotData ? (
                        <div className="h-full flex items-center justify-center p-4">
                          <img
                            src={report.screenshotData}
                            alt={`Screenshot of ${report.url}`}
                            className="max-w-full max-h-full object-contain rounded border border-slate-200 shadow-sm"
                          />
                        </div>
                      ) : (
                        <div className="h-full flex items-center justify-center text-slate-500">
                          <div className="text-center">
                            <p className="text-sm">Screenshot not available</p>
                            <p className="text-xs text-slate-400 mt-1">
                              Screenshot capture may have failed during analysis
                            </p>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Render AI prompts after scores position */}
            {renderAIPromptResults("after-scores")}

            {/* Render AI prompts after AI view position */}
            {renderAIPromptResults("after-ai-view")}

            {/* Content Analysis Section - How AI Search Engines Understand the Page */}
            {renderContentSection()}

            {/* Render AI prompts before analysis position */}
            {renderAIPromptResults("before-analysis")}

            <AnalysisResults report={report} />

            {/* How AI sees your site */}
            {(report.readabilityMarkdown ||
              report.extractedText ||
              report.cleanedHtml) && (
              <Card className="mb-8 mt-8">
                <CardContent className="p-6">
                  <h3 className="text-lg font-semibold text-slate-900 mb-4">
                    How AI sees your site
                  </h3>

                  {/* Semantic Summary */}
                  {report.aiPromptResults &&
                    (report.aiPromptResults as any).semantic_summary
                      ?.result && (
                      <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 mb-4">
                        <div className="flex items-start space-x-2">
                          <div className="flex-shrink-0 w-2 h-2 bg-blue-500 rounded-full mt-2"></div>
                          <div>
                            <p className="text-sm font-medium text-blue-900 mb-1">
                              AI Summary
                            </p>
                            <p className="text-blue-800 text-base leading-relaxed">
                              {
                                (report.aiPromptResults as any).semantic_summary
                                  .result
                              }
                            </p>
                          </div>
                        </div>
                      </div>
                    )}

                  {/* Markdown Content (no tabs) */}
                  {report.readabilityMarkdown ? (
                    <div className="relative">
                      <div className="relative bg-white border rounded-lg h-96 overflow-hidden">
                        <div className="absolute inset-0 p-4">
                          <div className="prose prose-sm max-w-none prose-headings:text-slate-900 prose-h1:text-2xl prose-h1:font-bold prose-h1:mb-4 prose-h2:text-xl prose-h2:font-semibold prose-h2:mb-3 prose-h3:text-lg prose-h3:font-medium prose-h3:mb-2 prose-p:text-slate-700 prose-p:leading-relaxed prose-p:mb-3 prose-ul:text-slate-700 prose-ol:text-slate-700 prose-li:mb-1 prose-strong:text-slate-900 prose-em:text-slate-800 prose-a:text-blue-600 prose-a:no-underline hover:prose-a:underline prose-blockquote:border-l-4 prose-blockquote:border-blue-200 prose-blockquote:pl-4 prose-blockquote:text-slate-600 prose-blockquote:italic opacity-30">
                            <div
                              dangerouslySetInnerHTML={{
                                __html: report.readabilityMarkdown
                                  .replace(
                                    /^# (.+)$/gm,
                                    '<h1 class="text-2xl font-bold mb-4">$1</h1>',
                                  )
                                  .replace(
                                    /^## (.+)$/gm,
                                    '<h2 class="text-xl font-semibold mb-3">$1</h2>',
                                  )
                                  .replace(
                                    /^### (.+)$/gm,
                                    '<h3 class="text-lg font-medium mb-2">$1</h3>',
                                  )
                                  .replace(/^#### (.+)$/gm, "<h4>$1</h4>")
                                  .replace(
                                    /^\*\*(.+?)\*\*/gm,
                                    "<strong>$1</strong>",
                                  )
                                  .replace(/^\*(.+?)\*/gm, "<em>$1</em>")
                                  .replace(/^\* (.+)$/gm, "<li>$1</li>")
                                  .replace(
                                    /^(\d+)\. (.+)$/gm,
                                    "<li>$1. $2</li>",
                                  )
                                  .replace(
                                    /\[(.+?)\]\((.+?)\)/g,
                                    '<a href="$2" className="text-blue-600 no-underline hover:underline">$1</a>',
                                  )
                                  .replace(
                                    /^> (.+)$/gm,
                                    '<blockquote className="border-l-4 border-blue-200 pl-4 text-slate-600 italic">$1</blockquote>',
                                  )
                                  .replace(
                                    /\n\n/g,
                                    '</p><p className="text-slate-700 leading-relaxed mb-3">',
                                  ) // Add class to new paragraphs
                                  .replace(
                                    /^(?!<[h|l|b|u|o])(.+)$/gm,
                                    '<p className="text-slate-700 leading-relaxed mb-3">$1</p>',
                                  ) // Add class to new paragraphs
                                  .replace(/<p><\/p>/g, "") // Remove empty paragraphs
                                  .replace(/<p>(<h[1-6]>)/g, "$1") // Merge paragraph with heading
                                  .replace(/(<\/h[1-6]>)<\/p>/g, "$1") // Merge heading with paragraph
                                  .replace(/<p>(<li>)/g, "<ul><li>$1") // Start ul tag correctly
                                  .replace(/(<\/li>)<\/p>/g, "$1</ul>") // End ul tag correctly
                                  .replace(/<\/ul><ul>/g, "") // Remove extra ul tags
                                  .replace(/<p>(<blockquote>)/g, "$1") // Merge paragraph with blockquote
                                  .replace(/(<\/blockquote>)<\/p>/g, "$1"), // Merge blockquote with paragraph
                              }}
                            />
                          </div>
                        </div>
                        <div className="absolute inset-0 flex items-center justify-center">
                          <Dialog>
                            <DialogTrigger asChild>
                              <Button
                                variant="secondary"
                                size="lg"
                                className="flex items-center gap-2 shadow-lg"
                                data-testid="button-modal-markdown"
                              >
                                <Maximize2 className="h-5 w-5" />
                                View Full
                              </Button>
                            </DialogTrigger>
                            <DialogContent className="max-w-4xl max-h-[80vh] overflow-hidden flex flex-col">
                              <DialogHeader>
                                <DialogTitle>
                                  Markdown Content - Full View
                                </DialogTitle>
                              </DialogHeader>
                              <div className="flex-1 overflow-y-auto bg-white border rounded-lg p-4 mt-4">
                                <div className="prose prose-sm max-w-none prose-headings:text-slate-900 prose-h1:text-2xl prose-h1:font-bold prose-h1:mb-4 prose-h2:text-xl prose-h2:font-semibold prose-h2:mb-3 prose-h3:text-lg prose-h3:font-medium prose-h3:mb-2 prose-p:text-slate-700 prose-p:leading-relaxed prose-p:mb-3 prose-ul:text-slate-700 prose-ol:text-slate-700 prose-li:mb-1 prose-strong:text-slate-900 prose-em:text-slate-800 prose-a:text-blue-600 prose-a:no-underline hover:prose-a:underline prose-blockquote:border-l-4 prose-blockquote:border-blue-200 prose-blockquote:pl-4 prose-blockquote:text-slate-600 prose-blockquote:italic">
                                  <div
                                    dangerouslySetInnerHTML={{
                                      __html: report.readabilityMarkdown
                                        .replace(
                                          /^# (.+)$/gm,
                                          '<h1 class="text-2xl font-bold mb-4">$1</h1>',
                                        )
                                        .replace(
                                          /^## (.+)$/gm,
                                          '<h2 class="text-xl font-semibold mb-3">$1</h2>',
                                        )
                                        .replace(
                                          /^### (.+)$/gm,
                                          '<h3 class="text-lg font-medium mb-2">$1</h3>',
                                        )
                                        .replace(/^#### (.+)$/gm, "<h4>$1</h4>")
                                        .replace(
                                          /^\*\*(.+?)\*\*/gm,
                                          "<strong>$1</strong>",
                                        )
                                        .replace(/^\*(.+?)\*/gm, "<em>$1</em>")
                                        .replace(/^\* (.+)$/gm, "<li>$1</li>")
                                        .replace(
                                          /^(\d+)\. (.+)$/gm,
                                          "<li>$1. $2</li>",
                                        )
                                        .replace(
                                          /\[(.+?)\]\((.+?)\)/g,
                                          '<a href="$2" className="text-blue-600 no-underline hover:underline">$1</a>',
                                        )
                                        .replace(
                                          /^> (.+)$/gm,
                                          '<blockquote className="border-l-4 border-blue-200 pl-4 text-slate-600 italic">$1</blockquote>',
                                        )
                                        .replace(
                                          /\n\n/g,
                                          '</p><p className="text-slate-700 leading-relaxed mb-3">',
                                        ) // Add class to new paragraphs
                                        .replace(
                                          /^(?!<[h|l|b|u|o])(.+)$/gm,
                                          '<p className="text-slate-700 leading-relaxed mb-3">$1</p>',
                                        ) // Add class to new paragraphs
                                        .replace(/<p><\/p>/g, "") // Remove empty paragraphs
                                        .replace(/<p>(<h[1-6]>)/g, "$1") // Merge paragraph with heading
                                        .replace(/(<\/h[1-6]>)<\/p>/g, "$1") // Merge heading with paragraph
                                        .replace(/<p>(<li>)/g, "<ul><li>$1") // Start ul tag correctly
                                        .replace(/(<\/li>)<\/p>/g, "$1</ul>") // End ul tag correctly
                                        .replace(/<\/ul><ul>/g, "") // Remove extra ul tags
                                        .replace(/<p>(<blockquote>)/g, "$1") // Merge paragraph with blockquote
                                        .replace(
                                          /(<\/blockquote>)<\/p>/g,
                                          "$1",
                                        ), // Merge blockquote with paragraph
                                    }}
                                  />
                                </div>
                              </div>
                            </DialogContent>
                          </Dialog>
                        </div>
                      </div>
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mt-3">
                        <p className="text-xs sm:text-sm text-slate-600">
                          Markdown formatting applied • Structured content view
                        </p>
                        <div className="flex gap-2">
                          {/* Open Markdown in New Window Link */}
                          <Button
                            variant="outline"
                            size="sm"
                            className="flex items-center gap-1"
                            onClick={() =>
                              window.open(
                                `/api/report/${jobId}/readability-markdown`,
                                "_blank",
                              )
                            }
                            data-testid="button-raw-markdown"
                          >
                            <ExternalLink className="h-4 w-4" />
                            View Markdown
                          </Button>
                          {/* Open Cleaned HTML in New Window Link */}
                          {report.cleanedHtml && (
                            <Button
                              variant="outline"
                              size="sm"
                              className="flex items-center gap-1"
                              onClick={() =>
                                window.open(
                                  `/api/report/${jobId}/cleaned-html`,
                                  "_blank",
                                )
                              }
                              data-testid="button-raw-html"
                            >
                              <ExternalLink className="h-4 w-4" />
                              View HTML
                            </Button>
                          )}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="bg-slate-50 rounded-lg p-4 text-center text-slate-500">
                      Markdown content not available
                    </div>
                  )}
                </CardContent>
              </Card>
            )}

            {/* Render AI prompts after analysis position */}
            {renderAIPromptResults("after-analysis")}

            {/* Render AI prompts at bottom position */}
            {renderAIPromptResults("bottom")}
          </>
        ) : (
          <>
            {/* Processing Header */}
            <div className="text-center mb-8">
              <h2 className="text-2xl font-bold text-slate-900 mb-2">
                Analyzing {report.url}
              </h2>
              <p className="text-slate-600">
                Job ID: <span className="font-mono text-sm">{jobId}</span>
              </p>
            </div>

            <ProgressTracker report={report} />
          </>
        )}
      </main>
    </div>
  );
}
