import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { CircularProgress } from "@/components/ui/circular-progress";
import { CheckCircle, AlertTriangle, Settings, Brain, BookOpen, Table, ClipboardList } from "lucide-react";
import type { AnalysisReport } from "@shared/schema";
import { CrawlabilityAnalysis } from "./crawlability-analysis";

interface AnalysisResultsProps {
  report: AnalysisReport;
}

export function AnalysisResults({ report }: AnalysisResultsProps) {
  const finalScores = report.finalScores as any;
  const deterministicData = report.deterministicData as any;
  const llmData = report.llmData as any;

  // Calculate individual section scores
  const calculateTechnicalScore = (data: any): number => {
    if (!data) return 0;
    let score = 0;
    let maxScore = 0;
    
    // HTTPS (20 points)
    maxScore += 20;
    if (data.technical_trust_signals?.https_enabled) score += 20;
    
    // Meta tags (15 points)
    maxScore += 15;
    if (data.technical_trust_signals?.meta_description_present) score += 7.5;
    if (data.technical_trust_signals?.title_tag_present) score += 7.5;
    
    // Schema markup (25 points)
    maxScore += 25;
    if (data.schema_analysis?.structured_data_present) {
      score += Math.min(25, (data.schema_analysis?.schema_types_found?.length || 0) * 5);
    }
    
    // Heading structure (20 points)
    maxScore += 20;
    if (data.structural_analysis?.heading_structure?.proper_hierarchy) score += 10;
    if (data.structural_analysis?.heading_structure?.h1_count === 1) score += 10;
    
    // Alt text coverage (10 points)
    maxScore += 10;
    score += ((data.structural_analysis?.multimedia_analysis?.alt_text_coverage || 0) / 100) * 10;
    
    // Robots.txt and sitemap (10 points)
    maxScore += 10;
    if (data.robots_txt_analysis?.accessible) score += 5;
    if (data.sitemap_analysis?.xml_sitemap_found) score += 5;
    
    return (score / maxScore) * 10; // Scale to 0-10
  };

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

  const technicalScore = calculateTechnicalScore(deterministicData);
  const aiContentScore = calculateAIContentScore(llmData);
  const readabilityScore = calculateReadabilityScore(deterministicData);
  const structuralScore = calculateStructuralScore(deterministicData);

  return (
    <div className="space-y-8">
      {/* Analysis Results Grid */}
      <div className="space-y-8">
        
        {/* Technical Analysis */}
        <Card>
          <CardContent className="p-6">
            <div className="flex items-center justify-between mb-6">
              <h3 className="text-lg font-semibold text-slate-900 flex items-center space-x-2">
                <Settings className="w-5 h-5 text-emerald-600" />
                <span>Technical Analysis</span>
              </h3>
              <CircularProgress
                value={technicalScore * 10}
                label=""
                color="emerald"
                size="sm"
              />
            </div>
            
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4 mb-6">
              {/* HTTPS Security Indicator */}
              <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg p-4 text-center">
                <div className="text-lg font-bold text-emerald-600 mb-1">
                  HTTPS
                </div>
                <div className="text-sm text-slate-600 dark:text-slate-300 mb-3">
                  Security
                </div>
                <div className="w-full bg-emerald-200 dark:bg-emerald-900 rounded-full h-1.5">
                  <div 
                    className="bg-emerald-500 h-1.5 rounded-full transition-all duration-300" 
                    style={{ width: deterministicData?.technical_trust_signals?.https_enabled ? "100%" : "0%" }}
                  ></div>
                </div>
              </div>

              {/* Robots.txt Indicator */}
              <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg p-4 text-center">
                <div className="text-lg font-bold text-blue-600 mb-1">
                  ROBOTS
                </div>
                <div className="text-sm text-slate-600 dark:text-slate-300 mb-3">
                  Crawling
                </div>
                <div className="w-full bg-blue-200 dark:bg-blue-900 rounded-full h-1.5">
                  <div 
                    className="bg-blue-500 h-1.5 rounded-full transition-all duration-300" 
                    style={{ width: deterministicData?.robots_txt_analysis?.accessible ? "95%" : "20%" }}
                  ></div>
                </div>
              </div>

              {/* Schema Markup Indicator */}
              <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg p-4 text-center">
                <div className="text-lg font-bold text-purple-600 mb-1">
                  SCHEMA
                </div>
                <div className="text-sm text-slate-600 dark:text-slate-300 mb-3">
                  Markup
                </div>
                <div className="w-full bg-purple-200 dark:bg-purple-900 rounded-full h-1.5">
                  <div 
                    className="bg-purple-500 h-1.5 rounded-full transition-all duration-300" 
                    style={{ 
                      width: deterministicData?.schema_analysis?.structured_data_present 
                        ? `${Math.min(100, (deterministicData?.schema_analysis?.schema_types_found?.length || 0) * 20)}%`
                        : "0%" 
                    }}
                  ></div>
                </div>
              </div>

              {/* XML Sitemap Indicator */}
              <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg p-4 text-center">
                <div className="text-lg font-bold text-orange-600 mb-1">
                  SITEMAP
                </div>
                <div className="text-sm text-slate-600 dark:text-slate-300 mb-3">
                  Structure
                </div>
                <div className="w-full bg-orange-200 dark:bg-orange-900 rounded-full h-1.5">
                  <div 
                    className="bg-orange-500 h-1.5 rounded-full transition-all duration-300" 
                    style={{ width: deterministicData?.sitemap_analysis?.xml_sitemap_found ? "100%" : "30%" }}
                  ></div>
                </div>
              </div>

              {/* Alt Text Coverage Indicator */}
              <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg p-4 text-center">
                <div className="text-lg font-bold text-teal-600 mb-1">
                  ALT TEXT
                </div>
                <div className="text-sm text-slate-600 dark:text-slate-300 mb-3">
                  Images
                </div>
                <div className="w-full bg-teal-200 dark:bg-teal-900 rounded-full h-1.5">
                  <div 
                    className="bg-teal-500 h-1.5 rounded-full transition-all duration-300" 
                    style={{ width: `${deterministicData?.structural_analysis?.multimedia_analysis?.alt_text_coverage || 0}%` }}
                  ></div>
                </div>
              </div>

              {/* Heading Structure Indicator */}
              <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg p-4 text-center">
                <div className="text-lg font-bold text-indigo-600 mb-1">
                  H1-H6
                </div>
                <div className="text-sm text-slate-600 dark:text-slate-300 mb-3">
                  Headings
                </div>
                <div className="w-full bg-indigo-200 dark:bg-indigo-900 rounded-full h-1.5">
                  <div 
                    className="bg-indigo-500 h-1.5 rounded-full transition-all duration-300" 
                    style={{ 
                      width: `${((deterministicData?.structural_analysis?.heading_structure?.proper_hierarchy ? 50 : 0) + 
                        (deterministicData?.structural_analysis?.heading_structure?.h1_count === 1 ? 50 : 0))}%` 
                    }}
                  ></div>
                </div>
              </div>
            </div>

            {/* Detailed Analysis */}
            <div className="space-y-4">
              <div className="bg-slate-50 dark:bg-slate-800/50 rounded-lg p-4">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-sm font-medium text-slate-700 dark:text-slate-300">HTTPS Security</span>
                  <Badge variant={deterministicData?.technical_trust_signals?.https_enabled ? "default" : "destructive"} className="text-xs">
                    {deterministicData?.technical_trust_signals?.https_enabled ? (
                      <>
                        <CheckCircle className="w-3 h-3 mr-1" />
                        Secure
                      </>
                    ) : (
                      <>
                        <AlertTriangle className="w-3 h-3 mr-1" />
                        Insecure
                      </>
                    )}
                  </Badge>
                </div>
                <Progress value={deterministicData?.technical_trust_signals?.https_enabled ? 100 : 0} className="h-2" />
              </div>

              <div className="bg-slate-50 dark:bg-slate-800/50 rounded-lg p-4">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-sm font-medium text-slate-700 dark:text-slate-300">Meta Tags</span>
                  <Badge variant={(deterministicData?.technical_trust_signals?.meta_description_present && deterministicData?.technical_trust_signals?.title_tag_present) ? "default" : "secondary"} className="text-xs">
                    {(deterministicData?.technical_trust_signals?.meta_description_present && deterministicData?.technical_trust_signals?.title_tag_present) ? "Complete" : "Incomplete"}
                  </Badge>
                </div>
                <Progress value={
                  ((deterministicData?.technical_trust_signals?.meta_description_present ? 50 : 0) + 
                   (deterministicData?.technical_trust_signals?.title_tag_present ? 50 : 0))
                } className="h-2" />
              </div>

              <div className="bg-slate-50 dark:bg-slate-800/50 rounded-lg p-4">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-sm font-medium text-slate-700 dark:text-slate-300">Heading Structure</span>
                  <Badge variant={(deterministicData?.structural_analysis?.heading_structure?.proper_hierarchy && deterministicData?.structural_analysis?.heading_structure?.h1_count === 1) ? "default" : "secondary"} className="text-xs">
                    {(deterministicData?.structural_analysis?.heading_structure?.proper_hierarchy && deterministicData?.structural_analysis?.heading_structure?.h1_count === 1) ? "Proper" : "Needs Work"}
                  </Badge>
                </div>
                <Progress value={
                  ((deterministicData?.structural_analysis?.heading_structure?.proper_hierarchy ? 50 : 0) + 
                   (deterministicData?.structural_analysis?.heading_structure?.h1_count === 1 ? 50 : 0))
                } className="h-2" />
              </div>
            </div>

            <div className="mt-6 pt-4 border-t border-slate-200">
              <h4 className="font-medium text-slate-900 mb-3">Technical Recommendations</h4>
              <ul className="space-y-2 text-sm text-slate-600">
                {deterministicData?.technical_trust_signals?.https_enabled ? (
                  <li className="flex items-start space-x-2">
                    <div className="w-2 h-2 bg-emerald-500 rounded-full mt-1.5"></div>
                    <span>Excellent HTTPS implementation with proper redirects</span>
                  </li>
                ) : (
                  <li className="flex items-start space-x-2">
                    <div className="w-2 h-2 bg-red-500 rounded-full mt-1.5"></div>
                    <span>Enable HTTPS for better security and SEO</span>
                  </li>
                )}
                {!deterministicData?.sitemap_analysis?.xml_sitemap_found && (
                  <li className="flex items-start space-x-2">
                    <div className="w-2 h-2 bg-amber-500 rounded-full mt-1.5"></div>
                    <span>Consider adding XML sitemap for better crawlability</span>
                  </li>
                )}
                {deterministicData?.schema_analysis?.schema_types_found?.length < 3 && (
                  <li className="flex items-start space-x-2">
                    <div className="w-2 h-2 bg-primary rounded-full mt-1.5"></div>
                    <span>Expand schema markup for enhanced rich snippets</span>
                  </li>
                )}
              </ul>
            </div>
          </CardContent>
        </Card>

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
            
            <div className="grid grid-cols-2 gap-4 mb-6">
              <div className="text-center p-4 bg-slate-50 rounded-lg">
                <div className="text-xl font-bold text-primary mb-1">
                  {(deterministicData?.readability_metrics?.flesch_reading_ease || 0).toFixed(1)}
                </div>
                <div className="text-xs text-slate-600">Flesch Reading Ease</div>
              </div>
              <div className="text-center p-4 bg-slate-50 rounded-lg">
                <div className="text-xl font-bold text-primary mb-1">
                  {(deterministicData?.readability_metrics?.flesch_kincaid_grade || 0).toFixed(1)}
                </div>
                <div className="text-xs text-slate-600">Grade Level</div>
              </div>
            </div>

            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-sm text-slate-700">Average Sentence Length</span>
                <span className="text-sm font-medium">
                  {(deterministicData?.readability_metrics?.avg_sentence_length || 0).toFixed(1)} words
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-sm text-slate-700">Complex Words</span>
                <span className="text-sm font-medium">
                  {(deterministicData?.readability_metrics?.complex_words_percentage || 0).toFixed(1)}%
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-sm text-slate-700">Passive Voice</span>
                <span className="text-sm font-medium">
                  {(deterministicData?.readability_metrics?.passive_voice_percentage || 0).toFixed(1)}%
                </span>
              </div>
            </div>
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
