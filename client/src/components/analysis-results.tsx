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
  BookOpen,
  Table,
  ClipboardList,
  ExternalLink,
  FileText,
} from "lucide-react";
import type { AnalysisReport } from "@shared/schema";
import { CrawlabilityAnalysis } from "./crawlability-analysis";
import { CompactToneAnalysis } from "./compact-tone-analysis";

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

  const calculateToneAudienceAlignment = (report: AnalysisReport): number => {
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
      if (
        suitability.includes("excellent") ||
        suitability.includes("perfect")
      ) {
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

  const calculateReadabilityScore = (
    data: any,
    report: AnalysisReport,
  ): number => {
    if (!data?.readability_metrics) return 0;

    const metrics = data.readability_metrics;
    let totalScore = 0;
    let weightSum = 0;

    // Flesch Reading Ease (40% weight) - made more generous
    const fleschScore = metrics.flesch_reading_ease || 0;
    const fleschNormalized = Math.min(10, Math.max(0, (fleschScore / 50) * 10)); // Changed from /60 to /50 for higher scores
    totalScore += fleschNormalized * 0.4;
    weightSum += 0.4;

    // Passive Voice (20% weight) - lower is better, made more lenient
    const passiveVoice = metrics.passive_voice_percentage || 0;
    const passiveScore = Math.max(0, 10 - (passiveVoice / 15) * 10); // Changed from /10 to /15 for higher scores
    totalScore += passiveScore * 0.2;
    weightSum += 0.2;

    // Average Sentence Length (20% weight) - made more lenient with longer sentences
    const avgSentenceLength = metrics.avg_sentence_length || 0;
    let sentenceLengthScore = 10;
    if (avgSentenceLength <= 18) {
      // Changed from 15 to 18
      sentenceLengthScore = 10;
    } else if (avgSentenceLength <= 25) {
      // Changed from 20 to 25
      sentenceLengthScore = 9;
    } else if (avgSentenceLength <= 30) {
      // Changed from 25 to 30
      sentenceLengthScore = 8; // Changed from 7 to 8
    } else if (avgSentenceLength <= 35) {
      // Changed from 30 to 35
      sentenceLengthScore = 6; // Changed from 5 to 6
    } else {
      sentenceLengthScore = Math.max(0, 4 - (avgSentenceLength - 35) / 10); // Changed from 3 to 4, 30 to 35
    }
    totalScore += sentenceLengthScore * 0.2;
    weightSum += 0.2;

    // Complex Words Percentage (20% weight) - made more lenient
    const complexWords = metrics.complex_words_percentage || 0;
    const complexWordsScore = Math.max(0, 10 - (complexWords / 35) * 10); // Changed from /30 to /35 for higher scores
    totalScore += complexWordsScore * 0.2;
    weightSum += 0.2;

    // Calculate base readability score
    const baseScore = weightSum > 0 ? totalScore / weightSum : 0;

    // Apply tone-audience alignment weighting
    const toneAlignmentMultiplier = calculateToneAudienceAlignment(report);
    const adjustedScore = baseScore * toneAlignmentMultiplier;

    // Return final score with a small base boost, capped at 10
    return Math.min(10, adjustedScore);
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

  const aiContentScore = calculateAIContentScore(llmData);
  const readabilityScore = calculateReadabilityScore(deterministicData, report);
  const structuralScore = calculateStructuralScore(deterministicData);

  return (
    <div className="space-y-8">
      {/* Analysis Results Grid */}
      <div className="space-y-8">
        {/* Readability Metrics */}
        <Card>
          <CardContent className="p-6">
            <div className="flex items-center justify-between mb-6">
              <h3 className="text-lg font-semibold text-slate-900 flex items-center space-x-2">
                <BookOpen className="w-5 h-5 text-blue-600" />
                <span>Readability Metrics</span>
              </h3>
              <div className="flex items-center space-x-3">
                <CircularProgress
                  value={readabilityScore * 10}
                  label=""
                  color="blue"
                  size="sm"
                />
              </div>
            </div>

            {/* Tone Analysis from AI Prompt */}
            {(() => {
              const aiResults = report.aiPromptResults as Record<string, any>;
              const toneAnalysis = aiResults?.tone_analysis;

              if (!toneAnalysis?.result && !toneAnalysis?.error) return null;

              return (
                <div className="mb-6 pb-6 border-b border-slate-200">
                  <div className="flex items-start space-x-3">
                    <span className="text-xl">🎭</span>
                    <div className="flex-1">
                      <h4 className="font-medium text-slate-900 mb-2">
                        Tone Analysis
                      </h4>
                      {toneAnalysis?.error ? (
                        <div className="bg-red-50 border border-red-200 rounded-lg p-3">
                          <p className="text-red-800 text-sm">
                            Error: {toneAnalysis.error}
                          </p>
                        </div>
                      ) : (
                        <CompactToneAnalysis data={toneAnalysis.result} />
                      )}
                      {toneAnalysis?.provider && (
                        <p className="text-xs text-slate-500 mt-2">
                          Analyzed by {toneAnalysis.provider}
                        </p>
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
                  <div className="mb-6 grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {/* Detailed Overview - Left Side */}
                    <div className="p-4 bg-blue-50 rounded-lg border border-blue-200">
                      <p className="text-sm text-slate-700 leading-relaxed">
                        {fleschInterpretation.detailedOverview}
                      </p>
                    </div>

                    {/* Score Breakdown - Right Side */}
                    <div className="p-3 bg-slate-50 rounded-lg">
                      <h4 className="text-xs font-semibold text-slate-900 mb-2">
                        Readability Metrics
                      </h4>
                      <div className="space-y-2">
                        <div className="flex items-center space-x-2">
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
                  {/* Readability Suggestions */}
                  <div className="mb-6 p-4 bg-amber-50 rounded-lg border border-amber-200">
                    <h4 className="text-sm font-semibold text-slate-900 mb-3 flex items-center space-x-2">
                      <span>💡</span>
                      <span>Readability Improvement Suggestions</span>
                    </h4>
                    <div className="space-y-3">
                      {(() => {
                        const suggestions = [];

                        // Flesch Reading Ease suggestions
                        if (fleschScore < 30) {
                          suggestions.push(
                            "Content is very difficult to read. Break down complex sentences and use simpler words.",
                          );
                        } else if (fleschScore < 60) {
                          suggestions.push(
                            "Simplify sentence structure and reduce technical jargon to improve readability.",
                          );
                        }

                        // Passive voice suggestions
                        const passiveVoice =
                          deterministicData?.readability_metrics
                            ?.passive_voice_percentage || 0;
                        if (passiveVoice > 20) {
                          suggestions.push(
                            `Reduce passive voice (currently ${passiveVoice.toFixed(1)}%). Use active voice: "We recommend" instead of "It is recommended".`,
                          );
                        } else if (passiveVoice > 10) {
                          suggestions.push(
                            `Consider reducing passive voice usage (currently ${passiveVoice.toFixed(1)}%) for clearer communication.`,
                          );
                        }

                        // Sentence length suggestions
                        const avgSentenceLength =
                          deterministicData?.readability_metrics
                            ?.avg_sentence_length || 0;
                        if (avgSentenceLength > 30) {
                          suggestions.push(
                            `Break up long sentences (currently ${avgSentenceLength.toFixed(1)} words average). Aim for 15-20 words per sentence.`,
                          );
                        } else if (avgSentenceLength > 20) {
                          suggestions.push(
                            `Shorten some sentences (currently ${avgSentenceLength.toFixed(1)} words average) for better flow.`,
                          );
                        }

                        // Complex words suggestions
                        if (complexWordsPercentage > 25) {
                          suggestions.push(
                            `Reduce complex vocabulary (currently ${complexWordsPercentage.toFixed(1)}%). Replace technical terms with simpler alternatives.`,
                          );
                        } else if (complexWordsPercentage > 15) {
                          suggestions.push(
                            `Consider simplifying some vocabulary (currently ${complexWordsPercentage.toFixed(1)}% complex words).`,
                          );
                        }

                        // Grade level suggestions
                        if (gradeLevel > 12) {
                          suggestions.push(
                            `Content requires college-level reading (Grade ${gradeLevel.toFixed(1)}). Simplify for broader audience appeal.`,
                          );
                        } else if (gradeLevel > 8) {
                          suggestions.push(
                            `Consider lowering reading level (currently Grade ${gradeLevel.toFixed(1)}) for wider accessibility.`,
                          );
                        }

                        // Add tone-audience alignment suggestions
                        const toneAlignmentMultiplier =
                          calculateToneAudienceAlignment(report);
                        if (toneAlignmentMultiplier < 1.0) {
                          const aiResults = report.aiPromptResults as Record<
                            string,
                            any
                          >;
                          const toneAnalysis = aiResults?.tone_analysis;
                          if (toneAnalysis?.result) {
                            try {
                              const parsedToneData =
                                typeof toneAnalysis.result === "string"
                                  ? JSON.parse(toneAnalysis.result)
                                  : toneAnalysis.result;
                              const toneData =
                                parsedToneData.audience_tone_analysis ||
                                parsedToneData;
                              const targetAudience = toneData?.target_audience;

                              if (targetAudience) {
                                suggestions.push(
                                  `Tone mismatch detected: Adjust your writing tone to better match your target audience (${targetAudience.segment}). This impacts your overall readability score.`,
                                );
                              } else {
                                suggestions.push(
                                  "Your writing tone may not match your target audience well, which affects readability. Consider adjusting your tone of voice.",
                                );
                              }
                            } catch (error) {
                              // Silent failure for parsing issues
                            }
                          }
                        } else if (toneAlignmentMultiplier > 1.1) {
                          suggestions.push(
                            "Excellent tone-audience alignment! Your writing style matches your target audience well, boosting your readability score.",
                          );
                        }

                        // If no major issues, provide general improvements
                        if (suggestions.length === 0) {
                          suggestions.push(
                            "Good readability overall! Consider adding more headings and bullet points to break up text visually.",
                          );
                        }

                        return suggestions
                          .slice(0, 5)
                          .map((suggestion, index) => (
                            <div
                              key={index}
                              className="flex items-start space-x-3"
                            >
                              <div className="w-2 h-2 bg-slate-400 rounded-full mt-2"></div>
                              <div className="flex-1">
                                <p className="text-sm text-slate-700 leading-relaxed">
                                  {suggestion}
                                </p>
                              </div>
                            </div>
                          ));
                      })()}
                    </div>
                  </div>
                  {/* Link to view extracted text */}
                  <div className="mt-6 pt-4 border-t border-slate-200">
                    <a
                      href={`/api/report/${report.id}/extracted-text`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center space-x-2 text-sm text-blue-600 hover:text-blue-800 hover:underline"
                    >
                      <ExternalLink className="w-4 h-4" />
                      <span>View extracted text used for analysis</span>
                    </a>
                    <p className="text-xs text-slate-500 mt-1">
                      See exactly what content was analyzed for readability
                      metrics
                    </p>
                  </div>
                </>
              );
            })()}
          </CardContent>
        </Card>

        {/* Structural Analysis */}
        <Card>
          <CardContent className="p-6">
            <div className="flex items-center justify-between mb-6">
              <h3 className="text-lg font-semibold text-slate-900 flex items-center space-x-2">
                <Table className="w-5 h-5 text-amber-600" />
                <span>Structural Analysis</span>
              </h3>
              <div className="flex items-center space-x-3">
                <CircularProgress
                  value={structuralScore * 10}
                  label=""
                  color="amber"
                  size="sm"
                />
              </div>
            </div>

            <div className="space-y-4">
              <div className="grid grid-cols-3 gap-4">
                <div className="text-center p-3 bg-slate-50 rounded-lg">
                  <div className="text-lg font-bold text-slate-900">
                    {deterministicData?.structural_analysis?.heading_structure
                      ?.h1_count || 0}
                  </div>
                  <div className="text-xs text-slate-600">H1 Tags</div>
                </div>
                <div className="text-center p-3 bg-slate-50 rounded-lg">
                  <div className="text-lg font-bold text-slate-900">
                    {deterministicData?.structural_analysis?.heading_structure
                      ?.h2_count || 0}
                  </div>
                  <div className="text-xs text-slate-600">H2 Tags</div>
                </div>
                <div className="text-center p-3 bg-slate-50 rounded-lg">
                  <div className="text-lg font-bold text-slate-900">
                    {deterministicData?.structural_analysis?.heading_structure
                      ?.h3_count || 0}
                  </div>
                  <div className="text-xs text-slate-600">H3 Tags</div>
                </div>
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm text-slate-700">Internal Links</span>
                  <span className="text-sm font-medium">
                    {deterministicData?.structural_analysis?.link_analysis
                      ?.internal_links || 0}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-sm text-slate-700">External Links</span>
                  <span className="text-sm font-medium">
                    {deterministicData?.structural_analysis?.link_analysis
                      ?.external_links || 0}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-sm text-slate-700">Images</span>
                  <span className="text-sm font-medium">
                    {deterministicData?.structural_analysis?.multimedia_analysis
                      ?.image_count || 0}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-sm text-slate-700">
                    Alt Text Coverage
                  </span>
                  <span className="text-sm font-medium text-emerald-600">
                    {(
                      deterministicData?.structural_analysis
                        ?.multimedia_analysis?.alt_text_coverage || 0
                    ).toFixed(0)}
                    %
                  </span>
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200">
                <h4 className="font-medium text-slate-900 mb-2">
                  Heading Hierarchy
                </h4>
                <div className="space-y-1 text-sm">
                  <div className="flex items-center space-x-2">
                    <div
                      className={`w-2 h-2 rounded-full ${
                        deterministicData?.structural_analysis
                          ?.heading_structure?.h1_count === 1
                          ? "bg-emerald-500"
                          : "bg-amber-500"
                      }`}
                    ></div>
                    <span className="text-slate-600">
                      {deterministicData?.structural_analysis?.heading_structure
                        ?.h1_count === 1
                        ? "Proper H1 usage"
                        : "Multiple or missing H1 tags"}
                    </span>
                  </div>
                  <div className="flex items-center space-x-2">
                    <div
                      className={`w-2 h-2 rounded-full ${
                        deterministicData?.structural_analysis
                          ?.heading_structure?.proper_hierarchy
                          ? "bg-emerald-500"
                          : "bg-amber-500"
                      }`}
                    ></div>
                    <span className="text-slate-600">
                      {deterministicData?.structural_analysis?.heading_structure
                        ?.proper_hierarchy
                        ? "Logical heading structure"
                        : "Some heading levels skipped"}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
      {/* Action Items */}
      <Card>
        <CardContent className="p-6">
          <h3 className="text-lg font-semibold text-slate-900 mb-6 flex items-center space-x-2">
            <ClipboardList className="w-5 h-5 text-primary" />
            <span>Recommended Action Items</span>
          </h3>

          <div className="grid md:grid-cols-2 gap-6">
            <div>
              <h4 className="font-medium text-emerald-700 mb-3">
                High Priority
              </h4>
              <ul className="space-y-2">
                {!deterministicData?.sitemap_analysis?.xml_sitemap_found && (
                  <li className="flex items-start space-x-3">
                    <div className="w-2 h-2 bg-emerald-500 rounded-full mt-2"></div>
                    <span className="text-sm text-slate-700">
                      Add comprehensive XML sitemap
                    </span>
                  </li>
                )}
                {!deterministicData?.schema_analysis
                  ?.structured_data_present && (
                  <li className="flex items-start space-x-3">
                    <div className="w-2 h-2 bg-emerald-500 rounded-full mt-2"></div>
                    <span className="text-sm text-slate-700">
                      Implement structured data/schema markup
                    </span>
                  </li>
                )}
                {!deterministicData?.structural_analysis?.heading_structure
                  ?.proper_hierarchy && (
                  <li className="flex items-start space-x-3">
                    <div className="w-2 h-2 bg-emerald-500 rounded-full mt-2"></div>
                    <span className="text-sm text-slate-700">
                      Fix heading hierarchy gaps
                    </span>
                  </li>
                )}
                {!deterministicData?.technical_trust_signals?.https_enabled && (
                  <li className="flex items-start space-x-3">
                    <div className="w-2 h-2 bg-emerald-500 rounded-full mt-2"></div>
                    <span className="text-sm text-slate-700">
                      Enable HTTPS security
                    </span>
                  </li>
                )}
              </ul>
            </div>
            <div>
              <h4 className="font-medium text-amber-700 mb-3">
                Medium Priority
              </h4>
              <ul className="space-y-2">
                {llmData?.content_optimization_suggestions
                  ?.slice(0, 3)
                  .map((suggestion: string, index: number) => (
                    <li key={index} className="flex items-start space-x-3">
                      <div className="w-2 h-2 bg-amber-500 rounded-full mt-2"></div>
                      <span className="text-sm text-slate-700">
                        {suggestion}
                      </span>
                    </li>
                  )) || (
                  <>
                    <li className="flex items-start space-x-3">
                      <div className="w-2 h-2 bg-amber-500 rounded-full mt-2"></div>
                      <span className="text-sm text-slate-700">
                        Add more multimedia content
                      </span>
                    </li>
                    <li className="flex items-start space-x-3">
                      <div className="w-2 h-2 bg-amber-500 rounded-full mt-2"></div>
                      <span className="text-sm text-slate-700">
                        Improve internal linking structure
                      </span>
                    </li>
                    <li className="flex items-start space-x-3">
                      <div className="w-2 h-2 bg-amber-500 rounded-full mt-2"></div>
                      <span className="text-sm text-slate-700">
                        Enhance author bio sections
                      </span>
                    </li>
                  </>
                )}
              </ul>
            </div>
          </div>
        </CardContent>
      </Card>
      {/* Crawlability Analysis */}
      {deterministicData?.crawlability_analysis && (
        <CrawlabilityAnalysis data={deterministicData.crawlability_analysis} />
      )}
    </div>
  );
}
