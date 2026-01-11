import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { CircularProgress } from "@/components/ui/circular-progress";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  CheckCircle,
  AlertTriangle,
  Brain,
  Table,
  ExternalLink,
  FileText,
} from "lucide-react";
import type { AnalysisReport } from "@shared/schema";
import { CrawlabilityAnalysis } from "./crawlability-analysis";
import { CompactToneAnalysis } from "./compact-tone-analysis";
import { EnhancedSchemaAnalysis } from "./enhanced-schema-analysis";
import { calculateReadabilityScore, calculateToneAudienceAlignment } from "@/lib/scoring";

// Helper functions for interpreting readability scores
function getFleschReadingEaseInterpretation(score: number): {
  level: string;
  description: string;
  color: string;
  audience: string;
  detailedOverview: string;
} {
  if (score >= 90) {
    return {
      level: "Very Easy",
      description: "Easily understood by an average 11-year-old student",
      color: "text-emerald-600",
      audience: "5th grade",
      detailedOverview: `Your web page has an average reading ease of ${score.toFixed(1)} out of 100. It should be easily understood by 10 to 11 year olds. The content is extremely simple with very short sentences and basic vocabulary suitable for elementary school children.`,
    };
  } else if (score >= 80) {
    return {
      level: "Easy",
      description: "Easily understood by 12- to 13-year-old students",
      color: "text-emerald-500",
      audience: "6th grade",
      detailedOverview: `Your web page has an average reading ease of ${score.toFixed(1)} out of 100. It should be easily understood by 12 to 13 year olds. The text uses simple language and short sentences, making it accessible to middle school students.`,
    };
  } else if (score >= 70) {
    return {
      level: "Fairly Easy",
      description: "Easily understood by 13- to 14-year-old students",
      color: "text-blue-500",
      audience: "7th grade",
      detailedOverview: `Your web page has an average reading ease of ${score.toFixed(1)} out of 100. It should be easily understood by 13 to 14 year olds. The content is straightforward with clear sentence structure suitable for junior high school students.`,
    };
  } else if (score >= 60) {
    return {
      level: "Standard",
      description: "Easily understood by 15- to 16-year-old students",
      color: "text-blue-600",
      audience: "8th-9th grade",
      detailedOverview: `Your web page has an average reading ease of ${score.toFixed(1)} out of 100. It should be easily understood by 15 to 16 year olds. This is considered plain English, suitable for general audiences and high school students.`,
    };
  } else if (score >= 50) {
    return {
      level: "Fairly Difficult",
      description: "Understood by 17- to 18-year-old students",
      color: "text-amber-500",
      audience: "10th-12th grade",
      detailedOverview: `Your web page has an average reading ease of ${score.toFixed(1)} out of 100. It should be understood by 17 to 18 year olds. The content requires a high school education level with some complex sentences and vocabulary.`,
    };
  } else if (score >= 40) {
    return {
      level: "Difficult",
      description: "Best understood by college students",
      color: "text-orange-500",
      audience: "College level",
      detailedOverview: `Your web page has an average reading ease of ${score.toFixed(1)} out of 100. It should be understood by 18 to 20 year olds. The text is fairly complex, requiring college-level reading comprehension with longer sentences and advanced vocabulary.`,
    };
  } else if (score >= 30) {
    return {
      level: "Difficult",
      description: "Best understood by college graduates",
      color: "text-orange-600",
      audience: "College graduate",
      detailedOverview: `Your web page has an average reading ease of ${score.toFixed(1)} out of 100. It should be understood by 20 to 22 year olds. The content is complex with sophisticated language typical of academic or professional writing.`,
    };
  } else if (score >= 20) {
    return {
      level: "Very Difficult",
      description: "Best understood by university graduates",
      color: "text-red-500",
      audience: "Graduate level",
      detailedOverview: `Your web page has an average reading ease of ${score.toFixed(1)} out of 100. It should be understood by 22 to 24 year olds. The text is highly complex with technical terminology and intricate sentence structures requiring advanced education.`,
    };
  } else if (score >= 10) {
    return {
      level: "Very Difficult",
      description: "Requires postgraduate education",
      color: "text-red-600",
      audience: "Post-graduate",
      detailedOverview: `Your web page has an average reading ease of ${score.toFixed(1)} out of 100. It requires readers aged 24+ with postgraduate education. The content is extremely complex with highly technical or specialized language.`,
    };
  } else {
    return {
      level: "Extremely Difficult",
      description: "Requires advanced postgraduate education",
      color: "text-red-700",
      audience: "Professional/Academic",
      detailedOverview: `Your web page has an average reading ease of ${score.toFixed(1)} out of 100. It requires professional or academic expertise to understand. The text is nearly incomprehensible to general audiences with extremely complex language and structure.`,
    };
  }
}

function getGradeLevelInterpretation(grade: number): {
  description: string;
  color: string;
} {
  if (grade <= 6) {
    return {
      description: "Elementary school level - very accessible",
      color: "text-emerald-600",
    };
  } else if (grade <= 8) {
    return {
      description: "Middle school level - easy to read",
      color: "text-blue-500",
    };
  } else if (grade <= 12) {
    return {
      description: "High school level - moderately complex",
      color: "text-amber-500",
    };
  } else if (grade <= 16) {
    return {
      description: "College level - requires higher education",
      color: "text-orange-500",
    };
  } else {
    return {
      description: "Graduate level - very complex",
      color: "text-red-500",
    };
  }
}

function getComplexityInterpretation(percentage: number): {
  level: string;
  description: string;
  color: string;
} {
  if (percentage <= 10) {
    return {
      level: "Low",
      description: "Simple vocabulary, easy to understand",
      color: "text-emerald-600",
    };
  } else if (percentage <= 20) {
    return {
      level: "Moderate",
      description: "Balanced vocabulary complexity",
      color: "text-blue-500",
    };
  } else if (percentage <= 30) {
    return {
      level: "High",
      description: "Many complex words, may be challenging",
      color: "text-amber-500",
    };
  } else {
    return {
      level: "Very High",
      description: "Predominantly complex vocabulary",
      color: "text-red-500",
    };
  }
}

interface AnalysisResultsProps {
  report: AnalysisReport;
}

export function AnalysisResults({ report }: AnalysisResultsProps) {
  const finalScores = report.finalScores as any;
  const deterministicData = report.deterministicData as any;
  const llmData = report.llmData as any;

  // Calculate individual section scores

  const calculateAIContentScore = (llmData: any): number => {
    if (!llmData) return 0;
    const clarityScore = llmData.llm_clarity_assessment?.score || 0;
    const eeatScore = llmData.llm_eeat_assessment?.overall_score || 0;
    const helpfulScore = llmData.llm_helpful_content_assessment?.score || 0;
    return (clarityScore + eeatScore + helpfulScore) / 3;
  };


  const aiContentScore = calculateAIContentScore(llmData);
  const readabilityScore = calculateReadabilityScore(deterministicData, report);

  return (
    <div id="analysis-results" className="space-y-8 scroll-mt-20">
      {/* Analysis Results Grid */}
      <div className="space-y-8">
        {/* Readability Metrics */}
        <Card className="border-0 shadow-lg shadow-slate-200/50 rounded-2xl overflow-hidden">
          <CardContent className="p-6 sm:p-8 md:p-10">
            <div className="flex items-center gap-3 mb-6 sm:mb-8">
              <CircularProgress
                value={readabilityScore * 10}
                label=""
                color="blue"
                size="sm"
              />
              <h3 className="text-lg sm:text-xl font-semibold text-slate-900">
                Readability
              </h3>
            </div>

            {/* Tone Analysis from AI Prompt */}
            {(() => {
              const aiResults = report.aiPromptResults as Record<string, any>;
              const toneAnalysis = aiResults?.tone_analysis;

              if (!toneAnalysis?.result && !toneAnalysis?.error) return null;

              return (
                <div className="mb-4 sm:mb-6 pb-4 sm:pb-6 border-b border-slate-200">
                  <div className="flex items-start space-x-2 sm:space-x-3">
                    <span className="text-lg sm:text-xl">🎭</span>
                    <div className="flex-1">
                      <h4 className="text-sm sm:text-base font-medium text-slate-900 mb-2">
                        Tone Analysis
                      </h4>
                      {toneAnalysis?.error ? (
                        <div className="bg-red-50 border border-red-200 rounded-lg p-2 sm:p-3">
                          <p className="text-red-800 text-xs sm:text-sm">
                            Error: {toneAnalysis.error}
                          </p>
                        </div>
                      ) : (
                        <CompactToneAnalysis data={toneAnalysis.result} />
                      )}
                    </div>
                  </div>
                </div>
              );
            })()}

            {(() => {
              const fleschScore =
                deterministicData?.readability_metrics?.flesch_reading_ease ||
                0;
              const gradeLevel =
                deterministicData?.readability_metrics?.flesch_kincaid_grade ||
                0;
              const complexWordsPercentage =
                deterministicData?.readability_metrics
                  ?.complex_words_percentage || 0;

              const fleschInterpretation =
                getFleschReadingEaseInterpretation(fleschScore);
              const gradeInterpretation =
                getGradeLevelInterpretation(gradeLevel);
              const complexityInterpretation = getComplexityInterpretation(
                complexWordsPercentage,
              );

              return (
                <>
                  {/* Overview and Metrics Row */}
                  <div className="mb-4 sm:mb-6 grid grid-cols-1 lg:grid-cols-2 gap-3 sm:gap-4">
                    {/* Detailed Overview - Left Side */}
                    <div className="p-3 sm:p-4 bg-blue-50 rounded-lg border border-blue-200">
                      <p className="text-sm text-slate-700 leading-relaxed">
                        {fleschInterpretation.detailedOverview}
                      </p>
                    </div>

                    {/* Score Breakdown - Right Side */}
                    <div className="p-2.5 sm:p-3 bg-slate-50 rounded-lg">
                      <h4 className="text-xs font-semibold text-slate-900 mb-1.5 sm:mb-2">
                        Readability Metrics
                      </h4>
                      <div className="space-y-1.5 sm:space-y-2">
                        <div className="flex items-center space-x-1.5 sm:space-x-2">
                          <div
                            className={`w-2 h-2 rounded-full ${
                              fleschScore >= 60
                                ? "bg-emerald-500"
                                : fleschScore >= 30
                                  ? "bg-amber-500"
                                  : "bg-red-500"
                            }`}
                          ></div>
                          <div className="flex-1 flex items-center justify-between">
                            <span className="text-xs text-slate-700">
                              Reading Ease
                            </span>
                            <span className="text-xs font-medium text-slate-900">
                              {fleschScore.toFixed(1)}/100
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center space-x-2">
                          <div
                            className={`w-2 h-2 rounded-full ${
                              (deterministicData?.readability_metrics
                                ?.passive_voice_percentage || 0) <= 10
                                ? "bg-emerald-500"
                                : (deterministicData?.readability_metrics
                                      ?.passive_voice_percentage || 0) <= 20
                                  ? "bg-amber-500"
                                  : "bg-red-500"
                            }`}
                          ></div>
                          <div className="flex-1 flex items-center justify-between">
                            <span className="text-xs text-slate-700">
                              Passive Voice
                            </span>
                            <span className="text-xs font-medium text-slate-900">
                              {(
                                deterministicData?.readability_metrics
                                  ?.passive_voice_percentage || 0
                              ).toFixed(1)}
                              %
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center space-x-2">
                          <div
                            className={`w-2 h-2 rounded-full ${
                              (deterministicData?.readability_metrics
                                ?.avg_sentence_length || 0) <= 20
                                ? "bg-emerald-500"
                                : (deterministicData?.readability_metrics
                                      ?.avg_sentence_length || 0) <= 30
                                  ? "bg-amber-500"
                                  : "bg-red-500"
                            }`}
                          ></div>
                          <div className="flex-1 flex items-center justify-between">
                            <span className="text-xs text-slate-700">
                              Avg Sentence Length
                            </span>
                            <span className="text-xs font-medium text-slate-900">
                              {(
                                deterministicData?.readability_metrics
                                  ?.avg_sentence_length || 0
                              ).toFixed(1)}{" "}
                              words
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center space-x-2">
                          <div
                            className={`w-2 h-2 rounded-full ${
                              complexWordsPercentage <= 15
                                ? "bg-emerald-500"
                                : complexWordsPercentage <= 25
                                  ? "bg-amber-500"
                                  : "bg-red-500"
                            }`}
                          ></div>
                          <div className="flex-1 flex items-center justify-between">
                            <span className="text-xs text-slate-700">
                              Complex Words
                            </span>
                            <span className="text-xs font-medium text-slate-900">
                              {complexWordsPercentage.toFixed(1)}%
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center space-x-2">
                          <div
                            className={`w-2 h-2 rounded-full ${
                              gradeLevel <= 8
                                ? "bg-emerald-500"
                                : gradeLevel <= 12
                                  ? "bg-amber-500"
                                  : "bg-red-500"
                            }`}
                          ></div>
                          <div className="flex-1 flex items-center justify-between">
                            <span className="text-xs text-slate-700">
                              Grade Level
                            </span>
                            <span className="text-xs font-medium text-slate-900">
                              {gradeLevel.toFixed(1)}
                            </span>
                          </div>
                        </div>

                        <div className="border-t pt-2 flex items-center space-x-2">
                          <div
                            className={`w-3 h-3 rounded-full ${
                              readabilityScore * 10 >= 70
                                ? "bg-emerald-500"
                                : readabilityScore * 10 >= 50
                                  ? "bg-amber-500"
                                  : "bg-red-500"
                            }`}
                          ></div>
                          <div className="flex-1 flex items-center justify-between">
                            <span className="text-xs font-semibold text-slate-900">
                              Total Score
                            </span>
                            <span className="text-xs font-bold text-primary">
                              {(readabilityScore * 10).toFixed(1)}/100
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                  {/* Structural Analysis Integration */}
                  <div className="mt-4 sm:mt-6 pt-4 sm:pt-6 border-t border-slate-200">
                    <h4 className="text-sm sm:text-base font-medium text-slate-900 mb-2 sm:mb-3 flex items-center space-x-2">
                      <Table className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-amber-600" />
                      <span>Structural Elements</span>
                    </h4>
                    
                    {/* Two-Column Layout */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6">
                      {/* Left Column: Heading Structure */}
                      <div className="space-y-3">
                        <div className="space-y-2">
                          <div className="flex items-center justify-between text-sm">
                            <span className="text-slate-600">H1 Tags</span>
                            <span className="font-semibold text-slate-900">
                              {deterministicData?.structural_analysis?.heading_structure?.h1_count || 0}
                            </span>
                          </div>
                          <div className="flex items-center justify-between text-sm">
                            <span className="text-slate-600">H2 Tags</span>
                            <span className="font-semibold text-slate-900">
                              {deterministicData?.structural_analysis?.heading_structure?.h2_count || 0}
                            </span>
                          </div>
                          <div className="flex items-center justify-between text-sm">
                            <span className="text-slate-600">H3 Tags</span>
                            <span className="font-semibold text-slate-900">
                              {deterministicData?.structural_analysis?.heading_structure?.h3_count || 0}
                            </span>
                          </div>
                        </div>
                        
                        <div className="pt-3 border-t border-slate-200 space-y-1.5">
                          <div className="flex items-center space-x-2 text-sm">
                            <div className={`w-2 h-2 rounded-full ${
                              deterministicData?.structural_analysis?.heading_structure?.h1_count === 1
                                ? "bg-emerald-500"
                                : "bg-amber-500"
                            }`}></div>
                            <span className="text-slate-600">
                              {deterministicData?.structural_analysis?.heading_structure?.h1_count === 1
                                ? "Proper H1 usage"
                                : "Multiple or missing H1 tags"}
                            </span>
                          </div>
                          <div className="flex items-center space-x-2 text-sm">
                            <div className={`w-2 h-2 rounded-full ${
                              deterministicData?.structural_analysis?.heading_structure?.proper_hierarchy
                                ? "bg-emerald-500"
                                : "bg-amber-500"
                            }`}></div>
                            <span className="text-slate-600">
                              {deterministicData?.structural_analysis?.heading_structure?.proper_hierarchy
                                ? "Logical heading structure"
                                : "Some heading levels skipped"}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Right Column: Links and Media */}
                      <div className="space-y-2">
                        <div className="flex items-center justify-between text-sm">
                          <span className="text-slate-600">Internal Links</span>
                          <span className="font-semibold text-slate-900">
                            {deterministicData?.structural_analysis?.link_analysis?.internal_links || 0}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-sm">
                          <span className="text-slate-600">External Links</span>
                          <span className="font-semibold text-slate-900">
                            {deterministicData?.structural_analysis?.link_analysis?.external_links || 0}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-sm">
                          <span className="text-slate-600">Images</span>
                          <span className="font-semibold text-slate-900">
                            {deterministicData?.structural_analysis?.multimedia_analysis?.image_count || 0}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-sm">
                          <span className="text-slate-600">Alt Text Coverage</span>
                          <span className="font-semibold text-emerald-600">
                            {(deterministicData?.structural_analysis?.multimedia_analysis?.alt_text_coverage || 0).toFixed(0)}%
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                </>
              );
            })()}
          </CardContent>
        </Card>

      </div>
      {/* Enhanced Schema Analysis */}
      {deterministicData?.enhanced_schema_analysis && (
        <EnhancedSchemaAnalysis data={deterministicData.enhanced_schema_analysis} />
      )}

      {/* Crawlability Analysis */}
      {deterministicData?.crawlability_analysis && (
        <CrawlabilityAnalysis 
          data={deterministicData.crawlability_analysis} 
          pageType={deterministicData?.enhanced_schema_analysis?.likelyPageType}
        />
      )}
    </div>
  );
}
