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
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CircularProgress } from "@/components/ui/circular-progress";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Search, Eye, User, Shield } from "lucide-react";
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
}

const contentMetrics: ContentMetric[] = [
  {
    name: "Word Count",
    description: "Optimal content length for comprehensive coverage",
    weight: 0.09,
    calculate: (report) => {
      const wordCount = report.deterministicData?.helpful_content_signals?.word_count || 0;
      
      // Score based on word count ranges optimized for AI readiness
      if (wordCount === 0) return 0;
      if (wordCount < 300) return Math.min(3, wordCount / 100); // Very short content
      if (wordCount < 600) return 3 + (wordCount - 300) / 100; // Short content
      if (wordCount < 1500) return 6 + (wordCount - 600) / 300; // Ideal range
      if (wordCount < 3000) return 9 + (wordCount - 1500) / 1500; // Long content
      return Math.max(8, 10 - (wordCount - 3000) / 2000); // Very long content (diminishing returns)
    }
  },
  {
    name: "Statistics",
    description: "Quantity and quality of data points and statistics",
    weight: 0.11,
    calculate: (report) => {
      try {
        const statsData = report.aiPromptResults?.stats?.result;
        if (!statsData) return 0;
        
        const parsed = typeof statsData === 'string' ? JSON.parse(statsData) : statsData;
        const statistics = parsed.statistics || [];
        const count = statistics.length;
        
        // Score based on count: 0=0, 5=5, 10=7.5, 15+=10
        if (count === 0) return 0;
        if (count <= 5) return count;
        if (count <= 10) return 5 + (count - 5) * 0.5;
        return Math.min(10, 7.5 + (count - 10) * 0.25);
      } catch {
        return 0;
      }
    }
  },
  {
    name: "Quotes",
    description: "Relevant quotes and citations from the content",
    weight: 0.11,
    calculate: (report) => {
      try {
        const quotesData = report.aiPromptResults?.quotes?.result;
        if (!quotesData) return 0;
        
        const parsed = typeof quotesData === 'string' ? JSON.parse(quotesData) : quotesData;
        const quotes = parsed.quotes || [];
        const count = quotes.length;
        
        // Score based on count: 0=0, 3=6, 5=8, 7+=10
        if (count === 0) return 0;
        if (count <= 3) return count * 2;
        if (count <= 5) return 6 + (count - 3);
        return Math.min(10, 8 + (count - 5) * 0.5);
      } catch {
        return 0;
      }
    }
  },
  {
    name: "References",
    description: "Internal and external links, especially to authoritative sources",
    weight: 0.12,
    calculate: (report) => {
      const internalLinks = report.deterministicData?.structural_analysis?.link_analysis?.internal_links || 0;
      const externalLinks = report.deterministicData?.structural_analysis?.link_analysis?.external_links || 0;
      const authorityLinks = report.deterministicData?.authoritativeness_signals?.external_authority_links || 0;
      
      // Score based on link quality and quantity
      let score = 0;
      
      // Internal links (max 3 points): good for navigation
      if (internalLinks >= 10) score += 3;
      else if (internalLinks >= 5) score += 2;
      else if (internalLinks >= 2) score += 1;
      
      // External links (max 3 points): shows research
      if (externalLinks >= 5) score += 3;
      else if (externalLinks >= 3) score += 2;
      else if (externalLinks >= 1) score += 1;
      
      // Authority links (max 4 points): high-quality references
      if (authorityLinks >= 3) score += 4;
      else if (authorityLinks >= 2) score += 3;
      else if (authorityLinks >= 1) score += 2;
      
      return Math.min(10, score);
    }
  },
  {
    name: "Author",
    description: "Author information and credibility signals",
    weight: 0.08,
    calculate: (report) => {
      const hasAuthor = report.contentAuthor && report.contentAuthor.trim().length > 0;
      const authorBio = report.deterministicData?.authoritativeness_signals?.author_bio_present || false;
      const contactInfo = report.deterministicData?.authoritativeness_signals?.contact_info_present || false;
      const socialLinks = report.deterministicData?.authoritativeness_signals?.social_media_links || 0;
      
      let score = 0;
      if (hasAuthor) score += 4; // Having an author name is important
      if (authorBio) score += 3; // Author bio adds credibility
      if (contactInfo) score += 2; // Contact info adds trust
      if (socialLinks > 0) score += 1; // Social media presence
      
      return Math.min(10, score);
    }
  },
  {
    name: "Freshness",
    description: "Content recency and timeliness",
    weight: 0.07,
    calculate: (report) => {
      const publishedDate = report.contentPublishedDate;
      if (!publishedDate) return 0;
      
      try {
        const published = new Date(publishedDate);
        const now = new Date();
        const daysDiff = Math.floor((now.getTime() - published.getTime()) / (1000 * 60 * 60 * 24));
        
        // Score based on age of content
        if (daysDiff < 0) return 0; // Future date, likely an error
        if (daysDiff <= 30) return 10; // Less than a month old - very fresh
        if (daysDiff <= 90) return 8; // 1-3 months old - fresh
        if (daysDiff <= 180) return 6; // 3-6 months old - recent
        if (daysDiff <= 365) return 4; // 6-12 months old - relatively recent
        if (daysDiff <= 730) return 2; // 1-2 years old - dated
        return 1; // More than 2 years old - outdated
      } catch {
        return 0; // Invalid date format
      }
    }
  },
  {
    name: "Clarity",
    description: "Content clarity and comprehension",
    weight: 0.14,
    calculate: (report) => {
      const clarityScore = report.llmData?.llm_clarity_assessment?.score || 0;
      return clarityScore;
    }
  },
  {
    name: "E-E-A-T",
    description: "Experience, Expertise, Authoritativeness, and Trustworthiness",
    weight: 0.14,
    calculate: (report) => {
      const eeatScore = report.llmData?.llm_eeat_assessment?.overall_score || 0;
      return eeatScore;
    }
  },
  {
    name: "Helpfulness",
    description: "How helpful and actionable the content is",
    weight: 0.14,
    calculate: (report) => {
      const helpfulScore = report.llmData?.llm_helpful_content_assessment?.score || 0;
      return helpfulScore;
    }
  }
  // Future metrics can be added here:
  // { name: "Answerable Questions", weight: 0.10, calculate: (report) => {...} }
];

const calculateDetailedContentScore = (report: any): { overall: number; breakdown: Record<string, number> } => {
  const breakdown: Record<string, number> = {};
  let weightedSum = 0;
  let totalWeight = 0;
  
  contentMetrics.forEach(metric => {
    const score = metric.calculate(report);
    breakdown[metric.name] = score;
    weightedSum += score * metric.weight;
    totalWeight += metric.weight;
  });
  
  const overall = totalWeight > 0 ? weightedSum / totalWeight : 0;
  
  return { overall, breakdown };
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
    const parsedToneData = typeof toneAnalysis.result === 'string' 
      ? JSON.parse(toneAnalysis.result) 
      : toneAnalysis.result;
    
    const toneData = parsedToneData.audience_tone_analysis || parsedToneData;
    const suitability = toneData?.suitability_assessment?.toLowerCase() || '';
    
    // Apply tone-audience alignment multiplier based on suitability assessment
    if (suitability.includes('excellent') || suitability.includes('perfect')) {
      return 1.2; // 20% boost for excellent tone-audience match
    } else if (suitability.includes('good') || suitability.includes('suitable')) {
      return 1.1; // 10% boost for good match
    } else if (suitability.includes('fair') || suitability.includes('moderate')) {
      return 1.0; // Neutral for fair match
    } else if (suitability.includes('poor') || suitability.includes('mismatch')) {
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
  if (data.structural_analysis.heading_structure?.proper_hierarchy)
    score += 25;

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
  const crawlability = (report.deterministicData as any)?.crawlability_analysis?.overallScore || 0;
  const authority = ((report.llmData as any)?.llm_eeat_assessment?.overall_score || 0) * 10;
  const readability = calculateReadabilityScore(report.deterministicData, report) * 10; // Scale to 0-100
  
  // Use the new detailed content scoring
  const contentScore = calculateDetailedContentScore(report).overall * 10;
  
  return Math.round((crawlability + authority + readability + contentScore) / 4);
};

const getReadinessDescription = (score: number): { text: string; color: string } => {
  if (score >= 80) return { text: "Pass", color: "text-emerald-600" };
  if (score >= 60) return { text: "Fair", color: "text-amber-600" };
  if (score >= 40) return { text: "Poor", color: "text-orange-600" };
  return { text: "Fail", color: "text-red-600" };
};

export default function Report() {
  const { jobId } = useParams();
  const [urlInput, setUrlInput] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [aiPromptPositions, setAiPromptPositions] = useState<Record<string, string>>({});
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const { isAuthenticated, isAdmin } = useAuth();
  
  const { data: report, isLoading, refetch } = useQuery({
    queryKey: ["/api/report", jobId],
    queryFn: () => getAnalysisReport(jobId!),
    enabled: !!jobId,
    refetchInterval: (data) => {
      // Poll every 3 seconds if still processing
      return (data && ((data as any).status === "complete" || (data as any).status === "failed")) ? false : 3000;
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
      return apiRequest(`/api/report/${jobId}/positions`, 'PATCH', positions);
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
    if (!processedUrl.startsWith('http://') && !processedUrl.startsWith('https://')) {
      processedUrl = 'https://' + processedUrl;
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
    const promptsForPosition = Object.entries(report.aiPromptResults as Record<string, any>)
      .filter(([name]) => (aiPromptPositions[name] || 'after-scores') === position);
    
    if (promptsForPosition.length === 0) return null;
    
    const filteredResults = Object.fromEntries(promptsForPosition);
    
    return (
      <div className="mb-8">
        <AIPromptResults 
          results={filteredResults}
        />
      </div>
    );
  };

  // Helper function to render Content section with specific AI insights
  const renderContentSection = () => {
    const contentScoreData = calculateDetailedContentScore(report);
    const contentPrompts = ['semantic_summary', 'quotes', 'stats'];
    const aiResults = report?.aiPromptResults as Record<string, any> || {};
    
    // Filter to only show content-related prompts that have results
    const availableContentPrompts = contentPrompts.filter(promptName => 
      aiResults[promptName]?.result || aiResults[promptName]?.error
    );

    return (
      <Card className="mb-8">
        <CardContent className="p-6">
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-lg font-semibold text-slate-900">Content Analysis</h3>
            <div className="flex items-center space-x-3">
              <span className="text-sm text-slate-600">Overall Score:</span>
              <CircularProgress
                value={contentScoreData.overall * 10}
                label=""
                color={
                  contentScoreData.overall * 10 >= 90 ? "emerald" :
                  contentScoreData.overall * 10 >= 50 ? "amber" :
                  "red"
                }
                size="sm"
              />
            </div>
          </div>
          <p className="text-sm text-slate-600 mb-6">
            How AI search engines understand your web page content
          </p>
          
          {/* Content Scoring Breakdown */}
          <div className="bg-slate-50 rounded-lg p-4 mb-6">
            <div className="flex items-center justify-between mb-3">
              <h4 className="font-medium text-slate-900 text-sm">Content Quality Metrics</h4>
              <div className="flex items-center space-x-2 text-sm">
                <span className="text-slate-600">Word Count:</span>
                <span className="font-medium text-blue-600">
                  {(report.deterministicData?.helpful_content_signals?.word_count || 0).toLocaleString()}
                </span>
              </div>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {contentMetrics.map((metric) => {
                const score = contentScoreData.breakdown[metric.name] || 0;
                const percentage = score * 10;
                
                return (
                  <div key={metric.name} className="bg-white rounded-lg p-3 border border-slate-200">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-medium text-slate-700">{metric.name}</span>
                      <span className="text-xs font-bold text-slate-900">{score.toFixed(1)}/10</span>
                    </div>
                    <div className="w-full bg-slate-200 rounded-full h-2">
                      <div 
                        className={`h-2 rounded-full transition-all duration-300 ${
                          percentage >= 80 ? 'bg-emerald-500' :
                          percentage >= 60 ? 'bg-amber-500' :
                          percentage >= 40 ? 'bg-orange-500' :
                          'bg-red-500'
                        }`}
                        style={{ width: `${percentage}%` }}
                      />
                    </div>
                    <p className="text-xs text-slate-500 mt-1 line-clamp-2" title={metric.description}>
                      {metric.description}
                    </p>
                  </div>
                );
              })}
            </div>
            
            {/* Metrics Legend */}
            <div className="mt-4 pt-3 border-t border-slate-200">
              <div className="grid grid-cols-2 md:grid-cols-3 gap-2 text-xs">
                <div className="flex items-center space-x-2">
                  <div className="w-3 h-3 rounded-full bg-emerald-500"></div>
                  <span className="text-slate-600">Excellent (8-10)</span>
                </div>
                <div className="flex items-center space-x-2">
                  <div className="w-3 h-3 rounded-full bg-amber-500"></div>
                  <span className="text-slate-600">Good (6-8)</span>
                </div>
                <div className="flex items-center space-x-2">
                  <div className="w-3 h-3 rounded-full bg-orange-500"></div>
                  <span className="text-slate-600">Fair (4-6)</span>
                </div>
                <div className="flex items-center space-x-2">
                  <div className="w-3 h-3 rounded-full bg-red-500"></div>
                  <span className="text-slate-600">Poor (0-4)</span>
                </div>
              </div>
            </div>
          </div>
          
          {/* Content Insights */}
          {availableContentPrompts.length > 0 && (
            <div className="space-y-6">
              <h4 className="font-medium text-slate-900 text-sm">Content Insights</h4>
              {availableContentPrompts.map((promptName) => {
                const result = aiResults[promptName];
                const promptLabels: Record<string, { title: string; icon: string }> = {
                  semantic_summary: { title: 'Content Summary', icon: '📄' },
                  quotes: { title: 'Key Quotes', icon: '💬' },
                  tone_analysis: { title: 'Tone Analysis', icon: '🎭' },
                  stats: { title: 'Content Statistics', icon: '📊' }
                };

                const config = promptLabels[promptName] || { title: promptName, icon: '🔍' };

                return (
                  <div key={promptName} className="border-l-4 border-blue-500 pl-4">
                    <div className="flex items-start space-x-3">
                      <span className="text-xl">{config.icon}</span>
                      <div className="flex-1">
                        <h4 className="font-medium text-slate-900 mb-2">{config.title}</h4>
                        {result?.error ? (
                          <div className="bg-red-50 border border-red-200 rounded-lg p-3">
                            <p className="text-red-800 text-sm">
                              Error: {result.error}
                            </p>
                          </div>
                        ) : (
                          <>
                            {/* Render custom components for quotes, stats, and tone analysis */}
                            {promptName === 'quotes' && result?.result ? (
                              <QuotesDisplay data={result.result} />
                            ) : promptName === 'stats' && result?.result ? (
                              <StatisticsDisplay data={result.result} />
                            ) : promptName === 'tone_analysis' && result?.result ? (
                              <ToneAnalysisDisplay data={result.result} />
                            ) : (
                              // Default rendering for other prompts
                              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                                <p className="text-slate-700 text-sm leading-relaxed whitespace-pre-wrap">
                                  {result?.result || 'Analysis pending...'}
                                </p>
                              </div>
                            )}
                          </>
                        )}
                        {result?.provider && (
                          <p className="text-xs text-slate-500 mt-2">
                            Analyzed by {result.provider}
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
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
            <div className="flex items-center space-x-3">
              <div className="w-8 h-8 bg-gradient-to-br from-primary to-violet-600 rounded-lg flex items-center justify-center">
                <svg className="w-4 h-4 text-white" fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M18 8a6 6 0 01-7.743 5.743L10 14l-1 1-1 1H6v2H2v-4l4.257-4.257A6 6 0 1118 8zm-6-4a1 1 0 100 2 2 2 0 012 2 1 1 0 102 0 4 4 0 00-4-4z" clipRule="evenodd" />
                </svg>
              </div>
              <div>
                <h1 className="text-xl font-bold text-slate-900">Generative Readiness</h1>
                <p className="text-xs text-slate-500">AI Website Analysis Tool</p>
              </div>
            </div>
            <nav className="hidden md:flex items-center space-x-6">
              <Link href="/" className="text-slate-600 hover:text-slate-900 font-medium">New Analysis</Link>
              {isAuthenticated && (
                <Link href="/settings" className="text-slate-600 hover:text-slate-900 font-medium flex items-center space-x-1">
                  <User className="w-4 h-4" />
                  <span>Profile</span>
                </Link>
              )}
              {isAdmin && (
                <Link href="/admin" className="text-slate-600 hover:text-slate-900 font-medium flex items-center space-x-1">
                  <Shield className="w-4 h-4" />
                  <span>Admin</span>
                </Link>
              )}
              <a href="#" className="text-slate-600 hover:text-slate-900 font-medium">Documentation</a>
              <a href="#" className="text-slate-600 hover:text-slate-900 font-medium">API</a>
            </nav>
          </div>
        </div>
      </header>
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {isFailed ? (
          <div className="max-w-2xl mx-auto text-center">
            <div className="bg-red-50 border border-red-200 rounded-lg p-8">
              <div className="text-red-600 mb-4">
                <svg className="w-12 h-12 mx-auto" fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z" clipRule="evenodd" />
                </svg>
              </div>
              <h2 className="text-xl font-semibold text-red-900 mb-2">Analysis Failed</h2>
              <p className="text-red-700 mb-4">We encountered an error while analyzing your website. Please try again.</p>
              <Button asChild>
                <a href="/">Start New Analysis</a>
              </Button>
            </div>
          </div>
        ) : isComplete ? (
          <>
            {/* Render AI prompts at top position */}
            {renderAIPromptResults('top')}
            
            {/* New Header Design */}
            <div className="bg-white rounded-lg border border-slate-200 p-6 mb-8">
              {/* Timestamp */}
              <div className="mb-4">
                <h3 className="text-sm font-medium text-slate-600">
                  Report from {report.createdAt ? new Date(report.createdAt).toLocaleDateString('en-US', { 
                    year: 'numeric', 
                    month: 'short', 
                    day: 'numeric' 
                  }) : 'Unknown'}, {report.createdAt ? new Date(report.createdAt).toLocaleTimeString('en-US', {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                    hour12: true
                  }) : 'Unknown'}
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

            {/* AI Readiness Score and Screenshot Card */}
            <Card className="mb-8">
              <CardContent className="p-6">
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  {/* Left side - AI Readiness Score */}
                  <div className="flex flex-col">
                    <h3 className="text-lg font-semibold text-slate-900 mb-4">
                      AI Readiness Score: <span className={getReadinessDescription(calculateTotalAIReadinessScore(report)).color}>
                        {getReadinessDescription(calculateTotalAIReadinessScore(report)).text}
                      </span>
                    </h3>
                    <div className="text-center">
                      <div className="flex justify-center mb-4">
                        <CircularProgress
                          value={calculateTotalAIReadinessScore(report)}
                          label={calculateTotalAIReadinessScore(report).toString()}
                          color={
                            calculateTotalAIReadinessScore(report) >= 90 ? "emerald" :
                            calculateTotalAIReadinessScore(report) >= 50 ? "amber" :
                            "red"
                          }
                          size="xl"
                          showLabel={false}
                        />
                      </div>
                      {/* Score Legend */}
                      <div className="flex justify-center mt-[30px] mb-[30px]">
                        <div className="flex items-center space-x-6 text-xs mt-[0px] mb-[0px]">
                          <div className="flex items-center space-x-1">
                            <div className="w-3 h-3 rounded-full" style={{backgroundColor: '#ff4e43'}}></div>
                            <span className="text-slate-600">0-49</span>
                          </div>
                          <div className="flex items-center space-x-1">
                            <div className="w-3 h-3 rounded-full" style={{backgroundColor: '#ffa400'}}></div>
                            <span className="text-slate-600">50-89</span>
                          </div>
                          <div className="flex items-center space-x-1">
                            <div className="w-3 h-3 rounded-full" style={{backgroundColor: '#0cce6a'}}></div>
                            <span className="text-slate-600">90-100</span>
                          </div>
                        </div>
                      </div>
                      
                      {/* AI readiness indicators */}
                      <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                        <div className="flex flex-col items-center space-y-2">
                          <CircularProgress
                            value={(report.deterministicData as any)?.crawlability_analysis?.overallScore || 0}
                            label="Crawlability"
                            color={
                              ((report.deterministicData as any)?.crawlability_analysis?.overallScore || 0) >= 90 ? "emerald" :
                              ((report.deterministicData as any)?.crawlability_analysis?.overallScore || 0) >= 50 ? "amber" :
                              "red"
                            }
                            size="xs"
                            showLabel={false}
                          />
                          <span className="text-xs font-medium text-slate-700 text-center">Crawlability</span>
                        </div>
                        <div className="flex flex-col items-center space-y-2">
                          <CircularProgress
                            value={((report.llmData as any)?.llm_eeat_assessment?.overall_score || 0) * 10}
                            label="E-E-A-T"
                            color={
                              ((report.llmData as any)?.llm_eeat_assessment?.overall_score || 0) * 10 >= 90 ? "emerald" :
                              ((report.llmData as any)?.llm_eeat_assessment?.overall_score || 0) * 10 >= 50 ? "amber" :
                              "red"
                            }
                            size="xs"
                            showLabel={false}
                          />
                          <span className="text-xs font-medium text-slate-700 text-center">E-E-A-T</span>
                        </div>
                        <div className="flex flex-col items-center space-y-2">
                          <CircularProgress
                            value={calculateReadabilityScore(report.deterministicData, report) * 10}
                            label="Readability"
                            color={
                              calculateReadabilityScore(report.deterministicData, report) * 10 >= 90 ? "emerald" :
                              calculateReadabilityScore(report.deterministicData, report) * 10 >= 50 ? "amber" :
                              "red"
                            }
                            size="xs"
                            showLabel={false}
                          />
                          <span className="text-xs font-medium text-slate-700 text-center">Readability</span>
                        </div>
                        <div className="flex flex-col items-center space-y-2">
                          <CircularProgress
                            value={calculateDetailedContentScore(report).overall * 10}
                            label="Content"
                            color={
                              calculateDetailedContentScore(report).overall * 10 >= 90 ? "emerald" :
                              calculateDetailedContentScore(report).overall * 10 >= 50 ? "amber" :
                              "red"
                            }
                            size="xs"
                            showLabel={false}
                          />
                          <span className="text-xs font-medium text-slate-700 text-center">Content</span>
                        </div>
                        <div className="flex flex-col items-center space-y-2">
                          <CircularProgress
                            value={(report.deterministicData as any)?.authority_scores?.domain_authority || 0}
                            label="Domain Auth"
                            color={
                              ((report.deterministicData as any)?.authority_scores?.domain_authority || 0) >= 90 ? "emerald" :
                              ((report.deterministicData as any)?.authority_scores?.domain_authority || 0) >= 50 ? "amber" :
                              "red"
                            }
                            size="xs"
                            showLabel={false}
                          />
                          <span className="text-xs font-medium text-slate-700 text-center">Domain Auth</span>
                        </div>
                        <div className="flex flex-col items-center space-y-2">
                          <CircularProgress
                            value={(report.deterministicData as any)?.authority_scores?.page_authority || 0}
                            label="Page Auth"
                            color={
                              ((report.deterministicData as any)?.authority_scores?.page_authority || 0) >= 90 ? "emerald" :
                              ((report.deterministicData as any)?.authority_scores?.page_authority || 0) >= 50 ? "amber" :
                              "red"
                            }
                            size="xs"
                            showLabel={false}
                          />
                          <span className="text-xs font-medium text-slate-700 text-center">Page Auth</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Right side - Screenshot */}
                  <div className="flex flex-col">
                    <h3 className="text-lg font-semibold text-slate-900 mb-4">Website Screenshot</h3>
                    <div className="border border-slate-200 rounded-lg overflow-hidden bg-slate-50" style={{ height: '400px' }}>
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
            {renderAIPromptResults('after-scores')}

            {/* How AI sees your site */}
            {report.readabilityMarkdown && (
              <Card className="mb-8">
                <CardContent className="p-6">
                  <h3 className="text-lg font-semibold text-slate-900 mb-4">How AI sees your site</h3>
                  
                  {/* Semantic Summary */}
                  {report.aiPromptResults && 
                   (report.aiPromptResults as any).semantic_summary?.result && (
                    <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 mb-4">
                      <div className="flex items-start space-x-2">
                        <div className="flex-shrink-0 w-2 h-2 bg-blue-500 rounded-full mt-2"></div>
                        <div>
                          <p className="text-sm font-medium text-blue-900 mb-1">AI Summary</p>
                          <p className="text-blue-800 text-base leading-relaxed">
                            {(report.aiPromptResults as any).semantic_summary.result}
                          </p>
                        </div>
                      </div>
                    </div>
                  )}
                  
                  <div className="relative bg-slate-50 rounded-lg p-4 max-h-96 overflow-hidden">
                    {/* Preview content with overlay */}
                    <pre className="whitespace-pre-wrap text-sm font-mono text-slate-700">
                      {report.readabilityMarkdown.split('\n').slice(0, 10).join('\n')}
                      {report.readabilityMarkdown.split('\n').length > 10 && '\n...'}
                    </pre>
                    
                    {/* Centered overlay button */}
                    <div className="absolute inset-0 flex items-center justify-center bg-[#f8fafc2e]">
                      <Dialog>
                        <DialogTrigger asChild>
                          <Button variant="outline" className="flex items-center gap-2 bg-white shadow-md hover:shadow-lg">
                            <Eye className="h-4 w-4" />
                            View full content
                          </Button>
                        </DialogTrigger>
                        <DialogContent className="max-w-4xl max-h-[80vh] overflow-hidden flex flex-col">
                          <DialogHeader>
                            <DialogTitle>How AI sees your site - Full Content</DialogTitle>
                          </DialogHeader>
                          <div className="flex-1 overflow-y-auto bg-slate-50 rounded-lg p-4 mt-4">
                            <pre className="whitespace-pre-wrap text-sm font-mono text-slate-700">
                              {report.readabilityMarkdown}
                            </pre>
                          </div>
                        </DialogContent>
                      </Dialog>
                    </div>
                  </div>
                  <p className="text-sm text-slate-600 mt-3">
                    {report.readabilityMarkdown.trim().split(/\s+/).filter(word => word.length > 0).length.toLocaleString()} words • Content extracted by Mozilla Readability
                  </p>
                </CardContent>
              </Card>
            )}

            {/* Render AI prompts after AI view position */}
            {renderAIPromptResults('after-ai-view')}

            {/* Content Analysis Section - How AI Search Engines Understand the Page */}
            {renderContentSection()}

            {/* Render AI prompts before analysis position */}
            {renderAIPromptResults('before-analysis')}

            <AnalysisResults report={report} />

            {/* Render AI prompts after analysis position */}
            {renderAIPromptResults('after-analysis')}

            {/* Render AI prompts at bottom position */}
            {renderAIPromptResults('bottom')}
          </>
        ) : (
          <>
            {/* Processing Header */}
            <div className="text-center mb-8">
              <h2 className="text-2xl font-bold text-slate-900 mb-2">Analyzing {report.url}</h2>
              <p className="text-slate-600">Job ID: <span className="font-mono text-sm">{jobId}</span></p>
            </div>

            <ProgressTracker report={report} />
          </>
        )}
      </main>
    </div>
  );
}
