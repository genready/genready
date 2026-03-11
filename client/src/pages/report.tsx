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
import { AiBotAccess } from "@/components/js-visibility-gap";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { CircularProgress } from "@/components/ui/circular-progress";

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

  // Lightweight status polling — only fetches status + finalScores (tiny payload)
  const {
    data: statusData,
  } = useQuery({
    queryKey: ["/api/report/status", jobId],
    queryFn: async () => {
      const res = await fetch(`/api/report/${jobId}/status`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to fetch status");
      return res.json();
    },
    enabled: !!jobId,
    refetchInterval: (data) => {
      return data &&
        ((data as any).status === "complete" ||
          (data as any).status === "failed")
        ? false
        : 3000;
    },
  });

  // Full report — only fetched once status is terminal (complete/failed)
  const isTerminal = statusData?.status === "complete" || statusData?.status === "failed";
  const {
    data: report,
    isLoading,
    refetch,
  } = useQuery({
    queryKey: ["/api/report", jobId],
    queryFn: () => getAnalysisReport(jobId!),
    enabled: !!jobId && isTerminal,
    // Don't refetch — we only need the full report once
    refetchInterval: false,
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

  // Show loading while we don't have even status data, or while waiting for full report after completion
  const currentStatus = (report as any)?.status || statusData?.status;
  if (!currentStatus || (isTerminal && !report)) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary mx-auto mb-4"></div>
          <p className="text-slate-600">Loading analysis report...</p>
        </div>
      </div>
    );
  }

  // While analysis is still running, show a progress state
  if (!isTerminal && !report) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary mx-auto mb-4"></div>
          <p className="text-slate-600">Analyzing {statusData?.url || 'your page'}...</p>
          <p className="text-slate-400 text-sm mt-1">This usually takes 15–30 seconds</p>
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

            <AiBotAccess
              gap={(report?.deterministicData as any)?.jsVisibilityGap ?? null}
              isJavascriptRendered={!!(report?.deterministicData as any)?.isJavascriptRendered}
              detectedFramework={(report?.deterministicData as any)?.detectedFramework ?? null}
            />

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
                      readabilityStaticMarkdown={(report as any).readabilityStaticMarkdown}
                      cleanedHtml={report.cleanedHtml}
                      serverWordCount={(report.deterministicData as any)?.helpful_content_signals?.word_count}
                      staticWordCount={(report.deterministicData as any)?.jsVisibilityGap?.staticWordCount}
                      hasJsGap={((report.deterministicData as any)?.jsVisibilityGap?.missingPercent ?? 0) >= 10}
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

            {/* Debug: Content Views */}
            {jobId && (
              <Card className="mb-10 border-0 shadow-lg shadow-slate-200/50 rounded-2xl overflow-hidden">
                <CardContent className="p-6 md:p-8">
                  <h3 className="text-sm font-semibold text-slate-400 uppercase tracking-wider mb-4">
                    Debug: Content Views
                  </h3>
                  <p className="text-xs text-slate-400 mb-4">
                    View the raw text extraction outputs used during analysis. Each opens in a new tab.
                  </p>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    {[
                      { type: 'raw-static', label: 'Raw Static', desc: 'Tag-stripped static HTML' },
                      { type: 'raw-rendered', label: 'Raw Rendered', desc: 'Tag-stripped rendered HTML' },
                      { type: 'readability-static', label: 'Readability Static', desc: 'Readability on static HTML' },
                      { type: 'readability-rendered', label: 'Readability Rendered', desc: 'Readability on rendered HTML' },
                    ].map(({ type, label, desc }) => (
                      <a
                        key={type}
                        href={`/api/report/${jobId}/debug-content?type=${type}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="group flex flex-col items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-center transition-all hover:border-blue-300 hover:bg-blue-50"
                      >
                        <span className="text-xs font-medium text-slate-700 group-hover:text-blue-700">
                          {label}
                        </span>
                        <span className="text-[10px] text-slate-400 group-hover:text-blue-500 leading-tight">
                          {desc}
                        </span>
                      </a>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}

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
