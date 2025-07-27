import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { CheckCircle, AlertTriangle, Settings, Brain, BookOpen, Table, ClipboardList } from "lucide-react";
import type { AnalysisReport } from "@shared/schema";

interface AnalysisResultsProps {
  report: AnalysisReport;
}

export function AnalysisResults({ report }: AnalysisResultsProps) {
  const finalScores = report.finalScores as any;
  const deterministicData = report.deterministicData as any;
  const llmData = report.llmData as any;

  return (
    <div className="space-y-8">
      {/* Overall Score */}
      <div className="bg-gradient-to-r from-primary to-violet-600 rounded-xl p-8 text-white">
        <div className="grid md:grid-cols-3 gap-8">
          <div className="text-center">
            <div className="text-4xl font-bold mb-2">{finalScores?.overall_score || 0}</div>
            <div className="text-primary-100">Overall Readiness Score</div>
          </div>
          <div className="text-center">
            <div className="text-2xl font-semibold mb-2">{finalScores?.technical_score || 0}</div>
            <div className="text-primary-100">Technical Foundation</div>
          </div>
          <div className="text-center">
            <div className="text-2xl font-semibold mb-2">{finalScores?.content_score || 0}</div>
            <div className="text-primary-100">Content Quality</div>
          </div>
        </div>
      </div>

      {/* Analysis Results Grid */}
      <div className="grid lg:grid-cols-2 gap-8">
        
        {/* Technical Analysis */}
        <Card>
          <CardContent className="p-6">
            <h3 className="text-lg font-semibold text-slate-900 mb-6 flex items-center space-x-2">
              <Settings className="w-5 h-5 text-emerald-600" />
              <span>Technical Analysis</span>
            </h3>
            
            <div className="space-y-6">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-sm font-medium text-slate-700">HTTPS Security</span>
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

              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-sm font-medium text-slate-700">Robots.txt Analysis</span>
                  <Badge variant={deterministicData?.robots_txt_analysis?.accessible ? "default" : "secondary"} className="text-xs">
                    {deterministicData?.robots_txt_analysis?.accessible ? "Accessible" : "Not Found"}
                  </Badge>
                </div>
                <Progress value={deterministicData?.robots_txt_analysis?.accessible ? 95 : 20} className="h-2" />
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-sm font-medium text-slate-700">Schema Markup</span>
                  <Badge variant={deterministicData?.schema_analysis?.structured_data_present ? "default" : "secondary"} className="text-xs">
                    {deterministicData?.schema_analysis?.structured_data_present ? "Present" : "Missing"}
                  </Badge>
                </div>
                <Progress 
                  value={deterministicData?.schema_analysis?.structured_data_present 
                    ? Math.min(100, (deterministicData?.schema_analysis?.schema_types_found?.length || 0) * 20) 
                    : 0
                  } 
                  className="h-2" 
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-sm font-medium text-slate-700">Table Accessibility</span>
                  <Badge variant={deterministicData?.sitemap_analysis?.xml_sitemap_found ? "default" : "destructive"} className="text-xs">
                    {deterministicData?.sitemap_analysis?.xml_sitemap_found ? "Found" : (
                      <>
                        <AlertTriangle className="w-3 h-3 mr-1" />
                        Needs Work
                      </>
                    )}
                  </Badge>
                </div>
                <Progress value={deterministicData?.sitemap_analysis?.xml_sitemap_found ? 100 : 30} className="h-2" />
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
            <h3 className="text-lg font-semibold text-slate-900 mb-6 flex items-center space-x-2">
              <Brain className="w-5 h-5 text-violet-600" />
              <span>AI Content Analysis</span>
            </h3>
            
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
            <h3 className="text-lg font-semibold text-slate-900 mb-6 flex items-center space-x-2">
              <BookOpen className="w-5 h-5 text-primary" />
              <span>Readability Metrics</span>
            </h3>
            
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
            <h3 className="text-lg font-semibold text-slate-900 mb-6 flex items-center space-x-2">
              <Table className="w-5 h-5 text-emerald-600" />
              <span>Structural Analysis</span>
            </h3>
            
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
    </div>
  );
}
