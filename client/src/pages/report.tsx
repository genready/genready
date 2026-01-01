import { useParams, useLocation } from "wouter";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useEffect, useState, useMemo } from "react";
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
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/use-auth";
import { useReportScores } from "@/hooks/use-report-scores";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { getCriticalCrawlabilityIssues } from "@/lib/scoring";
import { AlertTriangle } from "lucide-react";

const SCREENSHOT_HEIGHT = 400;

export default function Report() {
  const { jobId } = useParams();
  const [urlInput, setUrlInput] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [aiPromptPositions, setAiPromptPositions] = useState<
    Record<string, string>
  >({});
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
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
      return data &&
        ((data as any).status === "complete" ||
          (data as any).status === "failed")
        ? false
        : 3000;
    },
  });

  const scores = useReportScores(report);

  const criticalIssues = useMemo(() => {
    if (!report) return [];
    return getCriticalCrawlabilityIssues(report);
  }, [report]);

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
    <div className="flex min-h-screen bg-slate-50">
      <AnalysisSidebar
        isCollapsed={sidebarCollapsed}
        onToggle={() => setSidebarCollapsed(!sidebarCollapsed)}
      />
      <div className="flex flex-col flex-1 min-w-0">
        <Header hideLogo />
        <main className="flex-1 max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-8 w-full overflow-x-hidden">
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
                {(report as any).errorMessage || "We encountered an error while analyzing your website. Please try again."}
              </p>
              <Button asChild>
                <a href="/">Start New Analysis</a>
              </Button>
            </div>
          </div>
        ) : isComplete ? (
          <>
            {renderAIPromptResults("top")}

            <div className="bg-white rounded-lg border border-slate-200 p-6 mb-8">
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

              <div className="flex gap-3 mb-6">
                <Input
                  value={urlInput !== null ? urlInput : report.url}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder="Enter website URL..."
                  className="flex-1"
                  disabled={isAnalyzing}
                  data-testid="input-url"
                />
                <Button
                  onClick={handleAnalyze}
                  className="px-6"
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

            <Card className="mb-8">
              <CardContent className="p-6">
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div className="flex flex-col">
                    <h3 className="text-lg font-semibold text-slate-900 mb-4">
                      AI Readiness Score:{" "}
                      <span className={scores.readinessDescription.color}>
                        {scores.readinessDescription.text}
                      </span>
                    </h3>
                    <div className="text-center">
                      <div className="flex justify-center mb-4">
                        <CircularProgress
                          value={scores.totalAIReadinessScore}
                          label={scores.totalAIReadinessScore.toString()}
                          color={getScoreColor(scores.totalAIReadinessScore)}
                          size="xl"
                          showLabel={false}
                        />
                      </div>
                      <div className="flex justify-center mt-8 mb-8">
                        <div className="flex items-center space-x-6 text-xs">
                          <div className="flex items-center space-x-1">
                            <div className="w-3 h-3 rounded-full bg-red-500"></div>
                            <span className="text-slate-600">0-49</span>
                          </div>
                          <div className="flex items-center space-x-1">
                            <div className="w-3 h-3 rounded-full bg-amber-500"></div>
                            <span className="text-slate-600">50-89</span>
                          </div>
                          <div className="flex items-center space-x-1">
                            <div className="w-3 h-3 rounded-full bg-emerald-500"></div>
                            <span className="text-slate-600">90-100</span>
                          </div>
                        </div>
                      </div>

                      {criticalIssues.length > 0 && (
                        <div className="bg-red-50 border border-red-200 rounded-lg p-3 mt-4" data-testid="critical-issues-alert">
                          <div className="flex items-start gap-2">
                            <AlertTriangle className="w-4 h-4 text-red-600 flex-shrink-0 mt-0.5" />
                            <div>
                              <p className="text-sm font-medium text-red-800 mb-1">
                                Critical Crawlability Issues Detected
                              </p>
                              <ul className="text-xs text-red-700 space-y-1">
                                {criticalIssues.map((issue, idx) => (
                                  <li key={idx} data-testid={`critical-issue-${issue.type}`}>
                                    <span className="font-medium">{issue.label}:</span> {issue.description}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="mt-6 pt-6 border-t border-slate-200">
                      <div className="flex justify-between items-center gap-4">
                        <div className="flex-1 text-center">
                          <CircularProgress
                            value={scores.contentScore.overall * 10}
                            label=""
                            color={getScoreColor(
                              scores.contentScore.overall * 10,
                            )}
                            size="sm"
                            showLabel={false}
                          />
                          <p className="mt-2 text-xs font-medium text-slate-700">
                            Content
                          </p>
                        </div>

                        <div className="flex-1 text-center">
                          <CircularProgress
                            value={scores.readabilityScore * 10}
                            label=""
                            color={getScoreColor(scores.readabilityScore * 10)}
                            size="sm"
                            showLabel={false}
                          />
                          <p className="mt-2 text-xs font-medium text-slate-700">
                            Readability
                          </p>
                        </div>

                        <div className="flex-1 text-center">
                          <CircularProgress
                            value={scores.crawlabilityScore}
                            label=""
                            color={getScoreColor(scores.crawlabilityScore)}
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

                  <div className="flex flex-col">
                    <h3 className="text-lg font-semibold text-slate-900 mb-4">
                      Website Screenshot
                    </h3>
                    <div
                      className="border border-slate-200 rounded-lg overflow-hidden bg-slate-50"
                      style={{ height: `${SCREENSHOT_HEIGHT}px` }}
                    >
                      {report.screenshotData ? (
                        <div className="h-full flex items-center justify-center p-4">
                          <img
                            src={report.screenshotData}
                            alt={`Screenshot of ${report.url}`}
                            className="max-w-full max-h-full object-contain rounded border border-slate-200 shadow-sm"
                            data-testid="img-screenshot"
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
              <Card className="mb-8 mt-8">
                <CardContent className="p-6">
                  <h3 className="text-lg font-semibold text-slate-900 mb-4">
                    How AI sees your site
                  </h3>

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

                  {report.readabilityMarkdown ? (
                    <ContentViewTabs
                      readabilityMarkdown={report.readabilityMarkdown}
                      cleanedHtml={report.cleanedHtml}
                    />
                  ) : (
                    <div className="bg-slate-50 rounded-lg p-4 text-center text-slate-500">
                      Markdown content not available
                    </div>
                  )}
                </CardContent>
              </Card>
            )}

            {renderAIPromptResults("after-analysis")}

            {renderAIPromptResults("bottom")}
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
  );
}
