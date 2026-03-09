import { useParams, useLocation } from "wouter";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { getAnalysisReport, analyzeUrl } from "@/lib/api";
import { Header } from "@/components/header";
import { Footer } from "@/components/footer";
import { ProgressTracker } from "@/components/progress-tracker";
import { AnalysisResults } from "@/components/analysis-results";
import { AIPromptResults } from "@/components/ai-prompt-results";
import { ContentSection } from "@/components/content-section";
import { ContentViewTabs } from "@/components/content-view-tabs";
import { AnalysisSidebar } from "@/components/analysis-sidebar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { CircularProgress } from "@/components/ui/circular-progress";
import { AlertTriangle, Eye, EyeOff, TrendingDown } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/use-auth";
import { useReportScores } from "@/hooks/use-report-scores";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useIsMobile } from "@/hooks/use-mobile";
import { useDebugTiming } from "@/hooks/use-debug-timing";
import { ScoreHistoryChart } from "@/components/score-history-chart";
import { HelpPanelProvider } from "@/components/ui/help-panel";

const SCREENSHOT_HEIGHT = 400;

export default function Report() {
  const { jobId } = useParams();
  const [urlInput, setUrlInput] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [aiPromptPositions, setAiPromptPositions] = useState<
    Record<string, string>
  >({});
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const { isAuthenticated, isAdmin } = useAuth();
  const isMobile = useIsMobile();

  useEffect(() => {
    setMobileSidebarOpen(false);
    setSidebarCollapsed(false);
  }, [isMobile]);

  const {
    data: report,
    isLoading,
    refetch,
  } = useQuery({
    queryKey: ["/api/report", jobId],
    queryFn: () => getAnalysisReport(jobId!),
    enabled: !!jobId,
    refetchInterval: (data) => {
      return data &&
        ((data as any).status === "complete" ||
          (data as any).status === "failed")
        ? false
        : 3000;
    },
  });

  const scores = useReportScores(report);

  useDebugTiming(
    report?.deterministicData as { _stageTiming?: Record<string, number>; _analysisStartTime?: number; _analysisEndTime?: number } | null,
    report?.status,
    jobId
  );

  useEffect(() => {
    if (report?.aiPromptPositions) {
      setAiPromptPositions(report.aiPromptPositions as Record<string, string>);
    }
  }, [report?.aiPromptPositions]);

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

  const renderAIPromptResults = (position: string) => {
    if (!report?.aiPromptResults) return null;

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

  const getScoreColor = (value: number) => {
    if (value >= 90) return "emerald";
    if (value >= 50) return "amber";
    return "red";
  };

  return (
    <HelpPanelProvider>
    <div className="flex min-h-screen bg-slate-50">
      {isComplete && (
        <AnalysisSidebar
          isCollapsed={sidebarCollapsed}
          onToggle={() => setSidebarCollapsed(!sidebarCollapsed)}
          isMobile={isMobile}
          isOpen={mobileSidebarOpen}
          onClose={() => setMobileSidebarOpen(false)}
        />
      )}
      <div className="flex flex-col flex-1 min-w-0">
        <Header 
          hideLogo={!isMobile || !isComplete} 
          showMobileMenuButton={isMobile && isComplete}
          onMobileMenuClick={() => setMobileSidebarOpen(true)}
        />
        <main className="flex-1 max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-8 w-full overflow-x-hidden">
        {isFailed ? (
          <div className="max-w-2xl mx-auto">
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
              <h2 className="text-xl font-semibold text-red-900 mb-2 text-center">
                Analysis Could Not Be Completed
              </h2>
              <div className="text-red-700 mb-6" data-testid="text-error-message">
                {(() => {
                  const errorMessage = (report as any).errorMessage || "We encountered an error while analyzing your website. Please try again.";
                  const parts = errorMessage.split('\n\n');
                  const mainMessage = parts[0];
                  const hasDetails = parts.length > 1;
                  
                  return (
                    <div className="space-y-4">
                      <p className="text-center font-medium">{mainMessage}</p>
                      {hasDetails && (
                        <div className="bg-white/50 rounded-lg p-4 text-left">
                          {parts.slice(1).map((part: string, index: number) => {
                            if (part.startsWith('**') && part.includes('**')) {
                              const titleMatch = part.match(/\*\*(.+?)\*\*/);
                              const title = titleMatch ? titleMatch[1] : '';
                              const content = part.replace(/\*\*(.+?)\*\*\n?/, '');
                              const items = content.split('\n').filter((line: string) => line.startsWith('•'));
                              
                              return (
                                <div key={index}>
                                  {title && (
                                    <p className="font-semibold text-red-800 mb-2">{title}</p>
                                  )}
                                  <ul className="space-y-2">
                                    {items.map((item: string, itemIndex: number) => (
                                      <li key={itemIndex} className="flex items-start gap-2 text-sm text-red-700">
                                        <span className="text-red-400 mt-0.5">•</span>
                                        <span>{item.replace('• ', '')}</span>
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                              );
                            }
                            return <p key={index}>{part}</p>;
                          })}
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
              <div className="bg-white/50 rounded-lg p-4 mb-6">
                <p className="text-sm text-slate-600 mb-2">Attempted URL:</p>
                <code className="text-sm text-slate-800 break-all">{report.url}</code>
              </div>
              <div className="flex flex-col sm:flex-row gap-3 justify-center">
                <Button asChild variant="outline" data-testid="button-try-different">
                  <a href="/">Try a Different URL</a>
                </Button>
                <Button onClick={handleAnalyze} disabled={isAnalyzing} data-testid="button-retry">
                  {isAnalyzing ? "Retrying..." : "Retry This URL"}
                </Button>
              </div>
            </div>
          </div>
        ) : isComplete ? (
          <>
            {renderAIPromptResults("top")}

            <div className="bg-white rounded-2xl border border-slate-100 shadow-sm shadow-slate-100/50 p-6 md:p-8 mb-10">
              <div className="mb-5">
                <h3 className="text-sm font-medium text-slate-500">
                  Report from{" "}
                  {report.createdAt
                    ? new Date(report.createdAt).toLocaleDateString("en-US", {
                        year: "numeric",
                        month: "short",
                        day: "numeric",
                      })
                    : "Unknown"}
                  {" at "}
                  {report.createdAt
                    ? new Date(report.createdAt).toLocaleTimeString("en-US", {
                        hour: "2-digit",
                        minute: "2-digit",
                        hour12: true,
                      })
                    : "Unknown"}
                </h3>
              </div>

              <div className="relative">
                <Input
                  value={urlInput !== null ? urlInput : report.url}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder="Enter website URL..."
                  className="h-16 pl-6 pr-36 text-lg bg-white rounded-full border-2 border-slate-200 focus:border-blue-500 shadow-sm transition-all duration-200 focus-visible:ring-0 focus:ring-offset-0 focus:shadow-md"
                  disabled={isAnalyzing}
                  data-testid="input-url"
                />
                <div className="absolute inset-y-0 right-0 flex items-center pr-2">
                  <Button
                    onClick={handleAnalyze}
                    variant="primary"
                    disabled={isAnalyzing}
                    data-testid="button-analyze"
                  >
                    {isAnalyzing ? (
                      <>
                        <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white mr-2"></div>
                        <span>Analyzing...</span>
                      </>
                    ) : (
                      <span>Analyze</span>
                    )}
                  </Button>
                </div>
              </div>
            </div>

            {(report?.deterministicData as any)?.isJavascriptRendered && (() => {
              const gap = (report?.deterministicData as any)?.jsVisibilityGap;
              const hasGap = gap && typeof gap.staticWordCount === 'number';
              const severityConfig = {
                critical: { border: 'border-red-200', bg: 'bg-red-50', badge: 'bg-red-100 text-red-700 border-red-200', icon: 'text-red-500', label: 'Critical AI Visibility Gap' },
                medium:   { border: 'border-orange-200', bg: 'bg-orange-50', badge: 'bg-orange-100 text-orange-700 border-orange-200', icon: 'text-orange-500', label: 'Significant AI Visibility Gap' },
                low:      { border: 'border-amber-200', bg: 'bg-amber-50', badge: 'bg-amber-100 text-amber-700 border-amber-200', icon: 'text-amber-500', label: 'Partial AI Visibility Gap' },
              };
              const sev = severityConfig[gap?.severity as keyof typeof severityConfig] ?? severityConfig.medium;

              return (
                <div className={`mb-6 rounded-xl border ${sev.border} ${sev.bg} overflow-hidden`}>
                  {/* Header */}
                  <div className="flex items-start gap-3 px-5 py-4">
                    <AlertTriangle className={`mt-0.5 h-5 w-5 shrink-0 ${sev.icon}`} />
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 mb-2">
                        <span className="font-semibold text-slate-900">JavaScript-rendered page detected</span>
                        {hasGap && (
                          <span className={`inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full border ${sev.badge}`}>
                            <TrendingDown className="h-3 w-3" />
                            {sev.label}
                          </span>
                        )}
                      </div>

                      {/* Explanation */}
                      <div className="text-sm text-slate-700 space-y-2">
                        <p>
                          AI bots (like ChatGPT, Perplexity, or Claude) crawl millions of pages a day. To save money and time, they often use <strong>"lightweight" crawlers</strong> that look at the raw HTML immediately.
                        </p>
                        <p>
                          If your site relies on JavaScript to show text, these AI bots see an empty shell. They don't "wait" for your content to load. <strong>If the AI can't see your text in the raw HTML, your website effectively doesn't exist to them.</strong>
                        </p>
                        <p className="text-xs text-slate-500">
                          Note: Only a small number of AI crawlers (like Google's AI crawler) can render JavaScript. Most cannot.
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Visibility Gap Comparison */}
                  {hasGap && (
                    <div className="border-t border-slate-200 bg-white/60 px-5 py-4">
                      <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-3">AI Visibility Gap</p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
                        {/* Static / Bot view */}
                        <div className="rounded-lg border border-red-100 bg-red-50 px-4 py-3">
                          <div className="flex items-center gap-2 mb-1">
                            <EyeOff className="h-4 w-4 text-red-400" />
                            <span className="text-xs font-semibold text-red-700">Standard AI Bot View</span>
                          </div>
                          <div className="text-2xl font-bold text-red-700">
                            {gap.staticWordCount.toLocaleString()} <span className="text-sm font-normal">words</span>
                          </div>
                          {gap.staticSnippet && (
                            <p className="mt-2 text-xs text-red-600 italic line-clamp-2">
                              "{gap.staticSnippet.slice(0, 120)}{gap.staticSnippet.length > 120 ? '…' : ''}"
                            </p>
                          )}
                        </div>

                        {/* Browser / Full view */}
                        <div className={`rounded-lg border px-4 py-3 ${gap.renderedWordCount != null ? 'border-emerald-100 bg-emerald-50' : 'border-slate-200 bg-slate-50'}`}>
                          <div className="flex items-center gap-2 mb-1">
                            <Eye className={`h-4 w-4 ${gap.renderedWordCount != null ? 'text-emerald-500' : 'text-slate-400'}`} />
                            <span className={`text-xs font-semibold ${gap.renderedWordCount != null ? 'text-emerald-700' : 'text-slate-500'}`}>
                              {gap.renderedWithBrowser ? 'Headless Browser View' : 'Full Rendered View'}
                            </span>
                          </div>
                          {gap.renderedWordCount != null ? (
                            <div className="text-2xl font-bold text-emerald-700">
                              {gap.renderedWordCount.toLocaleString()} <span className="text-sm font-normal">words</span>
                            </div>
                          ) : (
                            <div className="mt-1">
                              <span className="text-sm font-medium text-slate-500">Not measured yet</span>
                              <p className="mt-1 text-xs text-slate-400">Enable headless rendering to see the full content count.</p>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Gap result */}
                      {gap.missingPercent != null ? (
                        <div className={`rounded-lg border px-4 py-3 flex items-center gap-3 ${sev.border} ${sev.bg}`}>
                          <TrendingDown className={`h-5 w-5 flex-shrink-0 ${sev.icon}`} />
                          <div>
                            <span className="font-bold text-slate-900 text-lg">⚠️ {gap.missingPercent}% Data Loss</span>
                            <p className="text-sm text-slate-700 mt-0.5">
                              AI bots are missing <strong>{gap.missingPercent}%</strong> of your content. Only <strong>{100 - gap.missingPercent}%</strong> of your words are visible to most AI crawlers.
                            </p>
                          </div>
                        </div>
                      ) : (
                        <div className="rounded-lg border border-amber-100 bg-amber-50 px-4 py-3 flex items-start gap-3">
                          <AlertTriangle className="h-4 w-4 text-amber-500 mt-0.5 flex-shrink-0" />
                          <p className="text-sm text-amber-800">
                            <strong>Data loss % unknown.</strong> The AI bot raw view shows <strong>{gap.staticWordCount} words</strong>. Enable headless browser rendering to measure what's being missed.
                          </p>
                        </div>
                      )}

                      {/* Fix advice */}
                      <div className="mt-3 text-xs text-slate-500">
                        <span className="font-semibold text-slate-600">How to fix it:</span> Use Server-Side Rendering (SSR) or Static Site Generation (SSG) so all content is in the raw HTML. Frameworks like Next.js, Nuxt, Astro, and Gatsby all support this.
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}

            <Card className="mb-10 border-0 shadow-lg shadow-slate-200/50 rounded-2xl overflow-hidden">
              <CardContent className="p-8 md:p-10">
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-10">
                  <div className="flex flex-col">
                    <h3 className="text-xl font-semibold text-slate-900 mb-6">
                      AI Readiness Score:{" "}
                      <span className={scores.readinessDescription.color}>
                        {scores.readinessDescription.text}
                      </span>
                    </h3>
                    <div className="text-center">
                      <div className="flex justify-center mb-6">
                        <CircularProgress
                          value={scores.totalAIReadinessScore}
                          label={scores.totalAIReadinessScore.toString()}
                          color={getScoreColor(scores.totalAIReadinessScore)}
                          size="xl"
                          showLabel={false}
                        />
                      </div>
                      <div className="flex justify-center mt-6 mb-6">
                        <div className="flex items-center gap-6 text-xs">
                          <div className="flex items-center gap-2">
                            <div className="w-3 h-3 rounded-full bg-red-500"></div>
                            <span className="text-slate-500">0-49</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <div className="w-3 h-3 rounded-full bg-amber-500"></div>
                            <span className="text-slate-500">50-89</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <div className="w-3 h-3 rounded-full bg-emerald-500"></div>
                            <span className="text-slate-500">90-100</span>
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="mt-8 pt-8 border-t border-slate-100">
                      <div className="flex justify-between items-center gap-6">
                        <div 
                          className="flex-1 text-center p-4 rounded-xl bg-slate-50/50 hover:bg-slate-50 transition-colors cursor-pointer group"
                          onClick={() => document.getElementById('content-section')?.scrollIntoView({ behavior: 'smooth' })}
                          data-testid="button-scroll-content"
                        >
                          <CircularProgress
                            value={scores.contentScore.overall * 10}
                            label=""
                            color={getScoreColor(
                              scores.contentScore.overall * 10,
                            )}
                            size="sm"
                            showLabel={false}
                          />
                          <p className="mt-3 text-sm font-medium text-slate-700 group-hover:text-primary transition-colors">
                            Content
                          </p>
                        </div>

                        <div 
                          className="flex-1 text-center p-4 rounded-xl bg-slate-50/50 hover:bg-slate-50 transition-colors cursor-pointer group"
                          onClick={() => document.getElementById('analysis-results')?.scrollIntoView({ behavior: 'smooth' })}
                          data-testid="button-scroll-readability"
                        >
                          <CircularProgress
                            value={scores.readabilityScore * 10}
                            label=""
                            color={getScoreColor(scores.readabilityScore * 10)}
                            size="sm"
                            showLabel={false}
                          />
                          <p className="mt-3 text-sm font-medium text-slate-700 group-hover:text-primary transition-colors">
                            Readability
                          </p>
                        </div>

                        <div 
                          className="flex-1 text-center p-4 rounded-xl bg-slate-50/50 hover:bg-slate-50 transition-colors cursor-pointer group"
                          onClick={() => document.getElementById('analysis-results')?.scrollIntoView({ behavior: 'smooth' })}
                          data-testid="button-scroll-crawlability"
                        >
                          <CircularProgress
                            value={scores.crawlabilityScore}
                            label=""
                            color={getScoreColor(scores.crawlabilityScore)}
                            size="sm"
                            showLabel={false}
                          />
                          <p className="mt-3 text-sm font-medium text-slate-700 group-hover:text-primary transition-colors">
                            Crawlability
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-col">
                    <h3 className="text-xl font-semibold text-slate-900 mb-6">
                      Website Screenshot
                    </h3>
                    <div
                      className="border border-slate-100 rounded-2xl overflow-hidden bg-gradient-to-br from-slate-50 to-slate-100"
                      style={{ height: `${SCREENSHOT_HEIGHT}px` }}
                    >
                      {(report.screenshotUrl || report.screenshotData) ? (
                        <div className="h-full flex items-center justify-center p-5">
                          <img
                            src={report.screenshotUrl || report.screenshotData || ''}
                            alt={`Screenshot of ${report.url}`}
                            className="max-w-full max-h-full object-contain rounded-xl border border-slate-200 shadow-lg"
                            data-testid="img-screenshot"
                          />
                        </div>
                      ) : (
                        <div className="h-full flex items-center justify-center p-5">
                          <div className="w-full max-w-[600px] h-full max-h-[350px] rounded-xl border border-slate-200 bg-slate-100 overflow-hidden relative">
                            <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/60 to-transparent animate-shimmer" />
                            <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-400">
                              <svg className="w-12 h-12 mb-3 opacity-50" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                              </svg>
                              <p className="text-sm font-medium">Loading screenshot...</p>
                              <p className="text-xs text-slate-300 mt-1">Capturing website preview</p>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>

            {renderAIPromptResults("after-scores")}

            {renderAIPromptResults("after-ai-view")}

            <ContentSection
              report={report}
              contentScoreData={scores.contentScore}
            />

            {renderAIPromptResults("before-analysis")}

            <AnalysisResults report={report} />

            {(report.readabilityMarkdown ||
              report.extractedText ||
              report.cleanedHtml) && (
              <Card className="mb-10 mt-10 border-0 shadow-lg shadow-slate-200/50 rounded-2xl overflow-hidden">
                <CardContent className="p-8 md:p-10">
                  <h3 className="text-lg sm:text-xl font-semibold text-slate-900 mb-2">
                    How AI sees your site
                  </h3>
                  <p className="text-sm text-slate-500 mb-6">
                    This is how AI crawlers likely filter and index your page. By stripping away visual styling and complex layouts, we can see exactly what content is visible to large language models.
                  </p>

                  {report.aiPromptResults &&
                    (report.aiPromptResults as any).semantic_summary
                      ?.result && (
                      <div className="bg-gradient-to-r from-blue-50 to-violet-50 border border-blue-100 rounded-xl p-5 mb-6">
                        <div className="flex items-start gap-3">
                          <div className="flex-shrink-0 w-8 h-8 bg-gradient-to-br from-blue-500 to-violet-500 rounded-lg flex items-center justify-center">
                            <svg className="w-4 h-4 text-white" fill="currentColor" viewBox="0 0 20 20">
                              <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a1 1 0 000 2v3a1 1 0 001 1h1a1 1 0 100-2v-3a1 1 0 00-1-1H9z" clipRule="evenodd" />
                            </svg>
                          </div>
                          <div>
                            <p className="text-sm font-semibold text-slate-800 mb-1">
                              AI Summary
                            </p>
                            <p className="text-slate-700 text-base leading-relaxed">
                              {
                                (report.aiPromptResults as any).semantic_summary
                                  .result
                              }
                            </p>
                          </div>
                        </div>
                      </div>
                    )}

                  {report.readabilityMarkdown ? (
                    <ContentViewTabs
                      readabilityMarkdown={report.readabilityMarkdown}
                      cleanedHtml={report.cleanedHtml}
                    />
                  ) : (
                    <div className="bg-slate-50 rounded-xl p-6 text-center text-slate-500">
                      Markdown content not available
                    </div>
                  )}
                </CardContent>
              </Card>
            )}

            {renderAIPromptResults("after-analysis")}

            {renderAIPromptResults("bottom")}

            {report.url && jobId && (
              <ScoreHistoryChart url={report.url} currentReportId={jobId} />
            )}
          </>
        ) : (
          <>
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
    </div>
    </HelpPanelProvider>
  );
}
