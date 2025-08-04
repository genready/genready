import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { CircularProgress } from "@/components/ui/circular-progress";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { CheckCircle, AlertTriangle, Brain, BookOpen, Table, ClipboardList, ExternalLink, FileText } from "lucide-react";
import type { AnalysisReport } from "@shared/schema";
import { CrawlabilityAnalysis } from "./crawlability-analysis";

// Helper functions for interpreting readability scores
function getFleschReadingEaseInterpretation(score: number): { 
  level: string; 
  description: string; 
  color: string;
  audience: string;
} {
  if (score >= 90) {
    return { 
      level: "Very Easy", 
      description: "Easily understood by an average 11-year-old student",
      color: "text-emerald-600",
      audience: "5th grade"
    };
  } else if (score >= 80) {
    return { 
      level: "Easy", 
      description: "Easily understood by 13- to 15-year-old students",
      color: "text-emerald-500",
      audience: "6th grade"
    };
  } else if (score >= 70) {
    return { 
      level: "Fairly Easy", 
      description: "Easily understood by 13- to 15-year-old students",
      color: "text-blue-500",
      audience: "7th grade"
    };
  } else if (score >= 60) {
    return { 
      level: "Standard", 
      description: "Easily understood by 15- to 17-year-old students",
      color: "text-blue-600",
      audience: "8th-9th grade"
    };
  } else if (score >= 50) {
    return { 
      level: "Fairly Difficult", 
      description: "Understood by 16- to 18-year-old students",
      color: "text-amber-500",
      audience: "10th-12th grade"
    };
  } else if (score >= 30) {
    return { 
      level: "Difficult", 
      description: "Best understood by university graduates",
      color: "text-orange-500",
      audience: "College level"
    };
  } else {
    return { 
      level: "Very Difficult", 
      description: "Best understood by university graduates",
      color: "text-red-500",
      audience: "Graduate level"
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
      color: "text-emerald-600"
    };
  } else if (grade <= 8) {
    return { 
      description: "Middle school level - easy to read",
      color: "text-blue-500"
    };
  } else if (grade <= 12) {
    return { 
      description: "High school level - moderately complex",
      color: "text-amber-500"
    };
  } else if (grade <= 16) {
    return { 
      description: "College level - requires higher education",
      color: "text-orange-500"
    };
  } else {
    return { 
      description: "Graduate level - very complex",
      color: "text-red-500"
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
      color: "text-emerald-600"
    };
  } else if (percentage <= 20) {
    return {
      level: "Moderate",
      description: "Balanced vocabulary complexity",
      color: "text-blue-500"
    };
  } else if (percentage <= 30) {
    return {
      level: "High",
      description: "Many complex words, may be challenging",
      color: "text-amber-500"
    };
  } else {
    return {
      level: "Very High",
      description: "Predominantly complex vocabulary",
      color: "text-red-500"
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

  const calculateReadabilityScore = (data: any): number => {
    if (!data?.readability_metrics) return 0;
    const fleschScore = data.readability_metrics.flesch_reading_ease || 0;
    // Convert Flesch score (0-100) to 0-10 scale, where 60+ is good
    return Math.min(10, Math.max(0, (fleschScore / 60) * 10));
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
    score += ((data.structural_analysis.multimedia_analysis?.alt_text_coverage || 0) / 100) * 25;
    
    // Has internal links (10 points)
    maxScore += 10;
    if ((data.structural_analysis.link_analysis?.internal_links || 0) > 0) score += 10;
    
    // Has external links (10 points)
    maxScore += 10;
    if ((data.structural_analysis.link_analysis?.external_links || 0) > 0) score += 10;
    
    return (score / maxScore) * 10; // Scale to 0-10
  };

  const aiContentScore = calculateAIContentScore(llmData);
  const readabilityScore = calculateReadabilityScore(deterministicData);
  const structuralScore = calculateStructuralScore(deterministicData);

  return (
    <div className="space-y-8">
      {/* Analysis Results Grid */}
      <div className="space-y-8">
        {/* AI-Powered Content Analysis */}
        <Card>
          <CardContent className="p-6">
            <div className="flex items-center justify-between mb-6">
              <h3 className="text-lg font-semibold text-slate-900 flex items-center space-x-2">
                <Brain className="w-5 h-5 text-violet-600" />
                <span>AI Content Analysis</span>
              </h3>
              <CircularProgress
                value={aiContentScore * 10}
                label=""
                color="violet"
                size="sm"
              />
            </div>
            
            <div className="space-y-6">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-sm font-medium text-slate-700">Content Clarity</span>
                  <span className="text-sm font-semibold text-slate-900">
                    {llmData?.llm_clarity_assessment?.score || 0}/10
                  </span>
                </div>
                <Progress value={(llmData?.llm_clarity_assessment?.score || 0) * 10} className="h-2" />
                <p className="text-xs text-slate-500 mt-1">
                  {llmData?.llm_clarity_assessment?.explanation || "Clear, well-structured content with good readability"}
                </p>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-sm font-medium text-slate-700">E-E-A-T Assessment</span>
                  <span className="text-sm font-semibold text-slate-900">
                    {llmData?.llm_eeat_assessment?.overall_score || 0}/10
                  </span>
                </div>
                <Progress value={(llmData?.llm_eeat_assessment?.overall_score || 0) * 10} className="h-2" />
                <p className="text-xs text-slate-500 mt-1">
                  {llmData?.llm_eeat_assessment?.explanation || "Strong expertise signals, good authoritativeness"}
                </p>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-sm font-medium text-slate-700">Helpful Content</span>
                  <span className="text-sm font-semibold text-slate-900">
                    {llmData?.llm_helpful_content_assessment?.score || 0}/10
                  </span>
                </div>
                <Progress value={(llmData?.llm_helpful_content_assessment?.score || 0) * 10} className="h-2" />
                <p className="text-xs text-slate-500 mt-1">
                  {llmData?.llm_helpful_content_assessment?.explanation || "Content addresses user intent effectively"}
                </p>
              </div>
            </div>

            <div className="mt-6 pt-4 border-t border-slate-200">
              <h4 className="font-medium text-slate-900 mb-3">AI Insights</h4>
              <div className="space-y-3">
                <div className="p-3 bg-violet-50 rounded-lg">
                  <p className="text-sm text-violet-800 font-medium">Site Type Detected</p>
                  <p className="text-xs text-violet-600">{llmData?.llm_inferred_site_type || "Business/Professional Services"}</p>
                </div>
                <div className="p-3 bg-emerald-50 rounded-lg">
                  <p className="text-sm text-emerald-800 font-medium">Content Strength</p>
                  <p className="text-xs text-emerald-600">Strong topical authority with comprehensive coverage</p>
                </div>
                {llmData?.content_optimization_suggestions?.[0] && (
                  <div className="p-3 bg-amber-50 rounded-lg">
                    <p className="text-sm text-amber-800 font-medium">Optimization Opportunity</p>
                    <p className="text-xs text-amber-600">{llmData.content_optimization_suggestions[0]}</p>
                  </div>
                )}
              </div>
            </div>

            {/* Markdown Content Section */}
            {report.markdownContent && (
              <div className="mt-6 pt-4 border-t border-slate-200">
                <div className="flex items-center justify-between mb-3">
                  <h4 className="font-medium text-slate-900">Page Content (Markdown)</h4>
                  <Dialog>
                    <DialogTrigger asChild>
                      <Button variant="outline" size="sm" className="flex items-center space-x-2">
                        <FileText className="w-4 h-4" />
                        <span>View Markdown</span>
                      </Button>
                    </DialogTrigger>
                    <DialogContent className="max-w-4xl h-[80vh]" aria-describedby="markdown-content-description">
                      <DialogHeader>
                        <DialogTitle>Page Content as Markdown</DialogTitle>
                        <p id="markdown-content-description" className="text-sm text-muted-foreground">
                          HTML content converted to markdown format for analysis
                        </p>
                      </DialogHeader>
                      <div className="flex-1 overflow-hidden">
                        <ScrollArea className="h-full pr-4">
                          <pre className="text-sm whitespace-pre-wrap font-mono bg-slate-50 dark:bg-slate-800 p-4 rounded-lg" style={{ color: '#fff' }}>
                            {report.markdownContent}
                          </pre>
                        </ScrollArea>
                      </div>
                    </DialogContent>
                  </Dialog>
                </div>
                <div className="p-3 bg-slate-50 rounded-lg">
                  <p className="text-xs text-slate-600 mb-2">
                    Content converted to markdown format for AI analysis
                  </p>
                  <p className="text-xs text-slate-500">
                    {report.markdownContent.trim().split(/\s+/).filter(word => word.length > 0).length.toLocaleString()} words • Click "View Markdown" to see full content
                  </p>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Readability Metrics */}
        <Card>
          <CardContent className="p-6">
            <div className="flex items-center justify-between mb-6">
              <h3 className="text-lg font-semibold text-slate-900 flex items-center space-x-2">
                <BookOpen className="w-5 h-5 text-blue-600" />
                <span>Readability Metrics</span>
              </h3>
              <CircularProgress
                value={readabilityScore * 10}
                label=""
                color="blue"
                size="sm"
              />
            </div>
            
            {(() => {
              const fleschScore = deterministicData?.readability_metrics?.flesch_reading_ease || 0;
              const gradeLevel = deterministicData?.readability_metrics?.flesch_kincaid_grade || 0;
              const complexWordsPercentage = deterministicData?.readability_metrics?.complex_words_percentage || 0;
              
              const fleschInterpretation = getFleschReadingEaseInterpretation(fleschScore);
              const gradeInterpretation = getGradeLevelInterpretation(gradeLevel);
              const complexityInterpretation = getComplexityInterpretation(complexWordsPercentage);
              
              return (
                <>
                  <div className="grid grid-cols-2 gap-4 mb-6">
                    <div className="p-4 bg-slate-50 rounded-lg">
                      <div className="text-center mb-3">
                        <div className="text-xl font-bold text-primary mb-1">
                          {fleschScore.toFixed(1)}
                        </div>
                        <div className="text-xs text-slate-600">Flesch Reading Ease</div>
                      </div>
                      <div className="text-center">
                        <Badge variant="outline" className={`${fleschInterpretation.color} border-current`}>
                          {fleschInterpretation.level}
                        </Badge>
                        <p className="text-xs text-slate-600 mt-2">{fleschInterpretation.description}</p>
                        <p className="text-xs font-medium text-slate-700 mt-1">Target: {fleschInterpretation.audience}</p>
                      </div>
                    </div>
                    
                    <div className="p-4 bg-slate-50 rounded-lg">
                      <div className="text-center mb-3">
                        <div className="text-xl font-bold text-primary mb-1">
                          {gradeLevel.toFixed(1)}
                        </div>
                        <div className="text-xs text-slate-600">Grade Level</div>
                      </div>
                      <div className="text-center">
                        <p className={`text-xs font-medium ${gradeInterpretation.color}`}>
                          {gradeInterpretation.description}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <span className="text-sm text-slate-700">Average Sentence Length</span>
                      <div className="text-right">
                        <span className="text-sm font-medium">
                          {(deterministicData?.readability_metrics?.avg_sentence_length || 0).toFixed(1)} words
                        </span>
                        <p className="text-xs text-slate-500">
                          {(deterministicData?.readability_metrics?.avg_sentence_length || 0) <= 15 ? "Good - concise sentences" : 
                           (deterministicData?.readability_metrics?.avg_sentence_length || 0) <= 20 ? "Moderate length" : 
                           "Long - consider shorter sentences"}
                        </p>
                      </div>
                    </div>
                    
                    <div className="flex items-center justify-between">
                      <span className="text-sm text-slate-700">Complex Words</span>
                      <div className="text-right">
                        <span className="text-sm font-medium">
                          {complexWordsPercentage.toFixed(1)}%
                        </span>
                        <div className="mt-1">
                          <Badge variant="outline" className={`${complexityInterpretation.color} border-current text-xs`}>
                            {complexityInterpretation.level}
                          </Badge>
                          <p className="text-xs text-slate-500 mt-1">{complexityInterpretation.description}</p>
                        </div>
                      </div>
                    </div>
                    
                    <div className="flex items-center justify-between">
                      <span className="text-sm text-slate-700">Passive Voice</span>
                      <div className="text-right">
                        <span className="text-sm font-medium">
                          {(deterministicData?.readability_metrics?.passive_voice_percentage || 0).toFixed(1)}%
                        </span>
                        <p className="text-xs text-slate-500">
                          {(deterministicData?.readability_metrics?.passive_voice_percentage || 0) <= 10 ? "Excellent - mostly active voice" :
                           (deterministicData?.readability_metrics?.passive_voice_percentage || 0) <= 20 ? "Good balance" :
                           "High - consider more active voice"}
                        </p>
                      </div>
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
                      See exactly what content was analyzed for readability metrics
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
              <CircularProgress
                value={structuralScore * 10}
                label=""
                color="amber"
                size="sm"
              />
            </div>
            
            <div className="space-y-4">
              <div className="grid grid-cols-3 gap-4">
                <div className="text-center p-3 bg-slate-50 rounded-lg">
                  <div className="text-lg font-bold text-slate-900">
                    {deterministicData?.structural_analysis?.heading_structure?.h1_count || 0}
                  </div>
                  <div className="text-xs text-slate-600">H1 Tags</div>
                </div>
                <div className="text-center p-3 bg-slate-50 rounded-lg">
                  <div className="text-lg font-bold text-slate-900">
                    {deterministicData?.structural_analysis?.heading_structure?.h2_count || 0}
                  </div>
                  <div className="text-xs text-slate-600">H2 Tags</div>
                </div>
                <div className="text-center p-3 bg-slate-50 rounded-lg">
                  <div className="text-lg font-bold text-slate-900">
                    {deterministicData?.structural_analysis?.heading_structure?.h3_count || 0}
                  </div>
                  <div className="text-xs text-slate-600">H3 Tags</div>
                </div>
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm text-slate-700">Internal Links</span>
                  <span className="text-sm font-medium">
                    {deterministicData?.structural_analysis?.link_analysis?.internal_links || 0}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-sm text-slate-700">External Links</span>
                  <span className="text-sm font-medium">
                    {deterministicData?.structural_analysis?.link_analysis?.external_links || 0}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-sm text-slate-700">Images</span>
                  <span className="text-sm font-medium">
                    {deterministicData?.structural_analysis?.multimedia_analysis?.image_count || 0}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-sm text-slate-700">Alt Text Coverage</span>
                  <span className="text-sm font-medium text-emerald-600">
                    {(deterministicData?.structural_analysis?.multimedia_analysis?.alt_text_coverage || 0).toFixed(0)}%
                  </span>
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200">
                <h4 className="font-medium text-slate-900 mb-2">Heading Hierarchy</h4>
                <div className="space-y-1 text-sm">
                  <div className="flex items-center space-x-2">
                    <div className={`w-2 h-2 rounded-full ${
                      deterministicData?.structural_analysis?.heading_structure?.h1_count === 1 
                        ? "bg-emerald-500" 
                        : "bg-amber-500"
                    }`}></div>
                    <span className="text-slate-600">
                      {deterministicData?.structural_analysis?.heading_structure?.h1_count === 1 
                        ? "Proper H1 usage" 
                        : "Multiple or missing H1 tags"
                      }
                    </span>
                  </div>
                  <div className="flex items-center space-x-2">
                    <div className={`w-2 h-2 rounded-full ${
                      deterministicData?.structural_analysis?.heading_structure?.proper_hierarchy 
                        ? "bg-emerald-500" 
                        : "bg-amber-500"
                    }`}></div>
                    <span className="text-slate-600">
                      {deterministicData?.structural_analysis?.heading_structure?.proper_hierarchy 
                        ? "Logical heading structure" 
                        : "Some heading levels skipped"
                      }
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
              <h4 className="font-medium text-emerald-700 mb-3">High Priority</h4>
              <ul className="space-y-2">
                {!deterministicData?.sitemap_analysis?.xml_sitemap_found && (
                  <li className="flex items-start space-x-3">
                    <div className="w-2 h-2 bg-emerald-500 rounded-full mt-2"></div>
                    <span className="text-sm text-slate-700">Add comprehensive XML sitemap</span>
                  </li>
                )}
                {!deterministicData?.schema_analysis?.structured_data_present && (
                  <li className="flex items-start space-x-3">
                    <div className="w-2 h-2 bg-emerald-500 rounded-full mt-2"></div>
                    <span className="text-sm text-slate-700">Implement structured data/schema markup</span>
                  </li>
                )}
                {!deterministicData?.structural_analysis?.heading_structure?.proper_hierarchy && (
                  <li className="flex items-start space-x-3">
                    <div className="w-2 h-2 bg-emerald-500 rounded-full mt-2"></div>
                    <span className="text-sm text-slate-700">Fix heading hierarchy gaps</span>
                  </li>
                )}
                {!deterministicData?.technical_trust_signals?.https_enabled && (
                  <li className="flex items-start space-x-3">
                    <div className="w-2 h-2 bg-emerald-500 rounded-full mt-2"></div>
                    <span className="text-sm text-slate-700">Enable HTTPS security</span>
                  </li>
                )}
              </ul>
            </div>
            <div>
              <h4 className="font-medium text-amber-700 mb-3">Medium Priority</h4>
              <ul className="space-y-2">
                {llmData?.content_optimization_suggestions?.slice(0, 3).map((suggestion: string, index: number) => (
                  <li key={index} className="flex items-start space-x-3">
                    <div className="w-2 h-2 bg-amber-500 rounded-full mt-2"></div>
                    <span className="text-sm text-slate-700">{suggestion}</span>
                  </li>
                )) || (
                  <>
                    <li className="flex items-start space-x-3">
                      <div className="w-2 h-2 bg-amber-500 rounded-full mt-2"></div>
                      <span className="text-sm text-slate-700">Add more multimedia content</span>
                    </li>
                    <li className="flex items-start space-x-3">
                      <div className="w-2 h-2 bg-amber-500 rounded-full mt-2"></div>
                      <span className="text-sm text-slate-700">Improve internal linking structure</span>
                    </li>
                    <li className="flex items-start space-x-3">
                      <div className="w-2 h-2 bg-amber-500 rounded-full mt-2"></div>
                      <span className="text-sm text-slate-700">Enhance author bio sections</span>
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
