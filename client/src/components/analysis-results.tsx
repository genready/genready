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
      detailedOverview: `Reading ease: ${score.toFixed(1)}/100 — extremely simple language. AI systems will extract this content flawlessly. However, content this simple may lack the depth and authority signals that AI models look for when choosing which sources to cite. Consider adding more substantive analysis.`,
    };
  } else if (score >= 80) {
    return {
      level: "Easy",
      description: "Easily understood by 12- to 13-year-old students",
      color: "text-emerald-500",
      audience: "6th grade",
      detailedOverview: `Reading ease: ${score.toFixed(1)}/100 — simple, clear language. This is highly accessible and AI systems can accurately extract and quote your content. Good balance of simplicity, though slightly more depth could improve citation-worthiness for complex topics.`,
    };
  } else if (score >= 70) {
    return {
      level: "Fairly Easy",
      description: "Easily understood by 13- to 14-year-old students",
      color: "text-blue-500",
      audience: "7th grade",
      detailedOverview: `Reading ease: ${score.toFixed(1)}/100 — clear and well-structured. This is the sweet spot: accessible to broad audiences while being substantive enough for AI to consider authoritative. AI systems can accurately extract key claims and cite them in responses.`,
    };
  } else if (score >= 60) {
    return {
      level: "Standard",
      description: "Easily understood by 15- to 16-year-old students",
      color: "text-blue-600",
      audience: "8th-9th grade",
      detailedOverview: `Reading ease: ${score.toFixed(1)}/100 — plain English, ideal for web content. This is the optimal range for AI readiness: your text is clear enough to be extracted without ambiguity and substantive enough to be worth citing. AI search engines favor this reading level.`,
    };
  } else if (score >= 50) {
    return {
      level: "Fairly Difficult",
      description: "Understood by 17- to 18-year-old students",
      color: "text-amber-500",
      audience: "10th-12th grade",
      detailedOverview: `Reading ease: ${score.toFixed(1)}/100 — moderately complex. AI systems can still parse this, but longer sentences and specialized vocabulary increase the risk of extraction errors. When AI summarizes your content, nuance may be lost. Consider simplifying where possible.`,
    };
  } else if (score >= 40) {
    return {
      level: "Difficult",
      description: "Best understood by college students",
      color: "text-orange-500",
      audience: "College level",
      detailedOverview: `Reading ease: ${score.toFixed(1)}/100 — complex language requiring close reading. AI systems may struggle to extract clean, quotable passages. Complex sentence structures often get simplified or misrepresented in AI-generated summaries, reducing your content's citation accuracy.`,
    };
  } else if (score >= 30) {
    return {
      level: "Difficult",
      description: "Best understood by college graduates",
      color: "text-orange-600",
      audience: "College graduate",
      detailedOverview: `Reading ease: ${score.toFixed(1)}/100 — dense, academic-level prose. AI models will likely paraphrase heavily rather than quote directly, increasing the chance of misrepresentation. Unless your audience is strictly academic, simplifying your language will significantly improve AI visibility.`,
    };
  } else if (score >= 20) {
    return {
      level: "Very Difficult",
      description: "Best understood by university graduates",
      color: "text-red-500",
      audience: "Graduate level",
      detailedOverview: `Reading ease: ${score.toFixed(1)}/100 — highly complex text. AI search engines typically skip content this dense in favor of more accessible sources covering the same topic. Your content may exist in AI training data but rarely gets surfaced in responses.`,
    };
  } else if (score >= 10) {
    return {
      level: "Very Difficult",
      description: "Requires postgraduate education",
      color: "text-red-600",
      audience: "Post-graduate",
      detailedOverview: `Reading ease: ${score.toFixed(1)}/100 — extremely complex, postgraduate-level text. AI systems almost never cite content at this reading level in general responses. It may only appear in highly specialized academic queries. Major readability improvements are needed for AI visibility.`,
    };
  } else {
    return {
      level: "Extremely Difficult",
      description: "Requires advanced postgraduate education",
      color: "text-red-700",
      audience: "Professional/Academic",
      detailedOverview: `Reading ease: ${score.toFixed(1)}/100 — near-incomprehensible to general audiences. AI systems cannot reliably extract meaningful passages from text this complex. This content is essentially invisible to AI search engines for all but the most niche queries.`,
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
            <p className="text-xs sm:text-sm text-slate-600 mb-4 sm:mb-6">
              AI systems prefer clear, well-structured text. Readable content gets extracted more accurately, cited more often, and quoted more faithfully in AI-generated responses.
            </p>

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
                      <div className="space-y-2.5 sm:space-y-3">
                        {/* Reading Ease */}
                        {(() => {
                          const status = fleschScore >= 60 ? 'good' : fleschScore >= 30 ? 'warn' : 'bad';
                          const verdict = fleschScore >= 60
                            ? 'Clear and accessible — AI can extract and cite this easily'
                            : fleschScore >= 45
                              ? 'Somewhat complex — consider simplifying for broader AI reach'
                              : fleschScore >= 30
                                ? 'Difficult to parse — AI may misinterpret or skip dense passages'
                                : 'Very difficult — most AI systems will struggle to extract useful citations';
                          return (
                            <div>
                              <div className="flex items-center space-x-1.5 sm:space-x-2">
                                <div className={`w-2 h-2 rounded-full ${status === 'good' ? 'bg-emerald-500' : status === 'warn' ? 'bg-amber-500' : 'bg-red-500'}`} />
                                <div className="flex-1 flex items-center justify-between">
                                  <span className="text-xs text-slate-700">Reading Ease</span>
                                  <span className="text-xs font-medium text-slate-900">{fleschScore.toFixed(1)}/100</span>
                                </div>
                              </div>
                              <p className={`text-xs mt-0.5 ml-3.5 sm:ml-4 ${status === 'good' ? 'text-emerald-700' : status === 'warn' ? 'text-amber-700' : 'text-red-700'}`}>{verdict}</p>
                            </div>
                          );
                        })()}

                        {/* Passive Voice */}
                        {(() => {
                          const pv = deterministicData?.readability_metrics?.passive_voice_percentage || 0;
                          const status = pv <= 10 ? 'good' : pv <= 20 ? 'warn' : 'bad';
                          const verdict = pv <= 10
                            ? 'Active and direct — ideal for AI extraction'
                            : pv <= 20
                              ? 'Some passive constructions — consider rephrasing for clarity'
                              : 'Heavy passive voice — AI struggles to identify who does what';
                          return (
                            <div>
                              <div className="flex items-center space-x-2">
                                <div className={`w-2 h-2 rounded-full ${status === 'good' ? 'bg-emerald-500' : status === 'warn' ? 'bg-amber-500' : 'bg-red-500'}`} />
                                <div className="flex-1 flex items-center justify-between">
                                  <span className="text-xs text-slate-700">Passive Voice</span>
                                  <span className="text-xs font-medium text-slate-900">{pv.toFixed(1)}%</span>
                                </div>
                              </div>
                              <p className={`text-xs mt-0.5 ml-3.5 sm:ml-4 ${status === 'good' ? 'text-emerald-700' : status === 'warn' ? 'text-amber-700' : 'text-red-700'}`}>{verdict}</p>
                            </div>
                          );
                        })()}

                        {/* Avg Sentence Length */}
                        {(() => {
                          const asl = deterministicData?.readability_metrics?.avg_sentence_length || 0;
                          const status = asl <= 20 ? 'good' : asl <= 30 ? 'warn' : 'bad';
                          const verdict = asl <= 20
                            ? 'Short, scannable sentences — easy for AI to parse'
                            : asl <= 25
                              ? 'Moderate length — still manageable for AI extraction'
                              : asl <= 30
                                ? 'Getting long — AI may lose context in complex sentences'
                                : 'Very long sentences — high risk of AI misquoting or truncating';
                          return (
                            <div>
                              <div className="flex items-center space-x-2">
                                <div className={`w-2 h-2 rounded-full ${status === 'good' ? 'bg-emerald-500' : status === 'warn' ? 'bg-amber-500' : 'bg-red-500'}`} />
                                <div className="flex-1 flex items-center justify-between">
                                  <span className="text-xs text-slate-700">Avg Sentence Length</span>
                                  <span className="text-xs font-medium text-slate-900">{asl.toFixed(1)} words</span>
                                </div>
                              </div>
                              <p className={`text-xs mt-0.5 ml-3.5 sm:ml-4 ${status === 'good' ? 'text-emerald-700' : status === 'warn' ? 'text-amber-700' : 'text-red-700'}`}>{verdict}</p>
                            </div>
                          );
                        })()}

                        {/* Complex Words */}
                        {(() => {
                          const status = complexWordsPercentage <= 15 ? 'good' : complexWordsPercentage <= 25 ? 'warn' : 'bad';
                          const verdict = complexWordsPercentage <= 15
                            ? 'Simple vocabulary — maximizes AI comprehension and citation accuracy'
                            : complexWordsPercentage <= 25
                              ? 'Some technical jargon — acceptable for specialized audiences'
                              : 'Heavy jargon — AI may substitute simpler terms or lose meaning';
                          return (
                            <div>
                              <div className="flex items-center space-x-2">
                                <div className={`w-2 h-2 rounded-full ${status === 'good' ? 'bg-emerald-500' : status === 'warn' ? 'bg-amber-500' : 'bg-red-500'}`} />
                                <div className="flex-1 flex items-center justify-between">
                                  <span className="text-xs text-slate-700">Complex Words</span>
                                  <span className="text-xs font-medium text-slate-900">{complexWordsPercentage.toFixed(1)}%</span>
                                </div>
                              </div>
                              <p className={`text-xs mt-0.5 ml-3.5 sm:ml-4 ${status === 'good' ? 'text-emerald-700' : status === 'warn' ? 'text-amber-700' : 'text-red-700'}`}>{verdict}</p>
                            </div>
                          );
                        })()}

                        {/* Grade Level */}
                        {(() => {
                          const status = gradeLevel <= 8 ? 'good' : gradeLevel <= 12 ? 'warn' : 'bad';
                          const verdict = gradeLevel <= 8
                            ? 'Accessible to general audiences — broadest AI citation potential'
                            : gradeLevel <= 12
                              ? 'Requires high school reading level — limits audience reach'
                              : 'College+ reading level — only specialist AI queries will cite this';
                          return (
                            <div>
                              <div className="flex items-center space-x-2">
                                <div className={`w-2 h-2 rounded-full ${status === 'good' ? 'bg-emerald-500' : status === 'warn' ? 'bg-amber-500' : 'bg-red-500'}`} />
                                <div className="flex-1 flex items-center justify-between">
                                  <span className="text-xs text-slate-700">Grade Level</span>
                                  <span className="text-xs font-medium text-slate-900">{gradeLevel.toFixed(1)}</span>
                                </div>
                              </div>
                              <p className={`text-xs mt-0.5 ml-3.5 sm:ml-4 ${status === 'good' ? 'text-emerald-700' : status === 'warn' ? 'text-amber-700' : 'text-red-700'}`}>{verdict}</p>
                            </div>
                          );
                        })()}

                        {/* Total Score */}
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

                </>
              );
            })()}
          </CardContent>
        </Card>

        {/* Structural Elements */}
        {deterministicData?.structural_analysis && (
          <Card className="border-0 shadow-lg shadow-slate-200/50 rounded-2xl overflow-hidden">
            <CardContent className="p-6 sm:p-8 md:p-10">
              <div className="flex items-center gap-3 mb-2">
                <Table className="w-5 h-5 text-amber-600" />
                <h3 className="text-lg sm:text-xl font-semibold text-slate-900">
                  Page Structure
                </h3>
              </div>
              <p className="text-xs sm:text-sm text-slate-600 mb-6">
                AI crawlers use headings, links, and media to understand page hierarchy and navigate your content. Well-structured pages are easier to index and cite.
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Heading Structure */}
                <div>
                  <h4 className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-3">Heading Hierarchy</h4>
                  <div className="space-y-2 mb-4">
                    {(['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const).map((tag) => {
                      const count = deterministicData?.structural_analysis?.heading_structure?.[`${tag}_count`] || 0;
                      if (tag !== 'h1' && tag !== 'h2' && tag !== 'h3' && count === 0) return null;
                      return (
                        <div key={tag} className="flex items-center justify-between text-sm">
                          <span className="text-slate-600 font-mono uppercase">{tag}</span>
                          <span className="font-semibold text-slate-900">{count}</span>
                        </div>
                      );
                    })}
                  </div>
                  <div className="pt-3 border-t border-slate-200 space-y-1.5">
                    <div className="flex items-center space-x-2 text-sm">
                      <div className={`w-2 h-2 rounded-full ${
                        deterministicData?.structural_analysis?.heading_structure?.h1_count === 1
                          ? "bg-emerald-500" : "bg-amber-500"
                      }`} />
                      <span className="text-slate-600">
                        {deterministicData?.structural_analysis?.heading_structure?.h1_count === 1
                          ? "Proper H1 usage — AI uses this as the page title"
                          : deterministicData?.structural_analysis?.heading_structure?.h1_count === 0
                            ? "Missing H1 — AI can't determine a clear page title"
                            : "Multiple H1 tags — AI may be confused about the main topic"}
                      </span>
                    </div>
                    <div className="flex items-center space-x-2 text-sm">
                      <div className={`w-2 h-2 rounded-full ${
                        deterministicData?.structural_analysis?.heading_structure?.proper_hierarchy
                          ? "bg-emerald-500" : "bg-amber-500"
                      }`} />
                      <span className="text-slate-600">
                        {deterministicData?.structural_analysis?.heading_structure?.proper_hierarchy
                          ? "Logical heading structure — AI can navigate sections clearly"
                          : "Heading levels skipped — may confuse AI's section understanding"}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Links and Media */}
                <div>
                  <h4 className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-3">Links & Media</h4>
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
                      <span className={`font-semibold ${
                        (deterministicData?.structural_analysis?.multimedia_analysis?.alt_text_coverage || 0) >= 80
                          ? "text-emerald-600"
                          : (deterministicData?.structural_analysis?.multimedia_analysis?.alt_text_coverage || 0) >= 50
                            ? "text-amber-600"
                            : "text-red-600"
                      }`}>
                        {(deterministicData?.structural_analysis?.multimedia_analysis?.alt_text_coverage || 0).toFixed(0)}%
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-slate-600">Videos</span>
                      <span className="font-semibold text-slate-900">
                        {deterministicData?.structural_analysis?.multimedia_analysis?.video_count || 0}
                      </span>
                    </div>
                  </div>
                  {(deterministicData?.structural_analysis?.multimedia_analysis?.image_count || 0) > 0 &&
                    (deterministicData?.structural_analysis?.multimedia_analysis?.alt_text_coverage || 0) < 80 && (
                    <p className="mt-3 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                      AI bots can't see images — they rely on alt text. Missing alt text means missing context.
                    </p>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>
        )}

      </div>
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
