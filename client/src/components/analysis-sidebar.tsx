import { useInfiniteQuery, useMutation, useQuery } from "@tanstack/react-query";
import { useCallback, useRef, useEffect, useState } from "react";
import { Link, useParams } from "wouter";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Button } from "@/components/ui/button";
import {
  Trash2,
  Share2,
  ChevronLeft,
  ChevronRight,
  Loader2,
  FileText,
  Copy,
  Check,
  UserPlus,
  MoreHorizontal,
  Plus,
  X,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { useContent } from "@/hooks/use-content";
import { useAuth } from "@/hooks/use-auth";
import type { AnalysisReport } from "@shared/schema";
import logoImage from "@assets/genready-ai-logo-150px_1764620632963.png";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";

interface ReportsResponse {
  reports: AnalysisReport[];
  total: number;
}

function formatUrl(url: string): string {
  try {
    const parsed = new URL(url);
    let formatted = parsed.hostname + parsed.pathname;
    if (formatted.endsWith("/")) {
      formatted = formatted.slice(0, -1);
    }
    if (formatted.length > 35) {
      formatted = formatted.substring(0, 32) + "...";
    }
    return formatted;
  } catch {
    return url.substring(0, 35);
  }
}

function getOverallScore(report: AnalysisReport): number | null {
  const finalScores = report.finalScores as { overall?: number } | null;
  if (finalScores?.overall !== undefined) {
    return Math.round(finalScores.overall);
  }
  return null;
}

function getScoreColor(score: number): string {
  if (score >= 80) return "text-emerald-600 bg-emerald-50";
  if (score >= 60) return "text-amber-600 bg-amber-50";
  if (score >= 40) return "text-orange-600 bg-orange-50";
  return "text-red-600 bg-red-50";
}

interface AnalysisSidebarProps {
  isCollapsed: boolean;
  onToggle: () => void;
  isMobile?: boolean;
  isOpen?: boolean;
  onClose?: () => void;
}

export function AnalysisSidebar({
  isCollapsed,
  onToggle,
  isMobile = false,
  isOpen = false,
  onClose,
}: AnalysisSidebarProps) {
  const { jobId } = useParams();
  const { toast } = useToast();
  const { getContent } = useContent("global");
  const { isAuthenticated } = useAuth();
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [logoError, setLogoError] = useState(false);
  const observerRef = useRef<IntersectionObserver | null>(null);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);

  const { data: logoData, isLoading: isLogoLoading } = useQuery<{
    logoUrl: string | null;
  }>({
    queryKey: ["/api/logo"],
  });

  useEffect(() => {
    setLogoError(false);
  }, [logoData?.logoUrl]);

  useEffect(() => {
    if (isMobile && isOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [isMobile, isOpen]);

  const currentLogo =
    logoError || !logoData?.logoUrl ? logoImage : logoData.logoUrl;

  const {
    data,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isLoading,
    isError,
  } = useInfiniteQuery({
    queryKey: ["/api/my-reports"],
    queryFn: async ({ pageParam = 0 }) => {
      const response = await apiRequest(
        `/api/my-reports?limit=20&offset=${pageParam}`,
        "GET",
      );
      return response.json() as Promise<ReportsResponse>;
    },
    getNextPageParam: (lastPage, allPages) => {
      const totalFetched = allPages.reduce(
        (sum, page) => sum + page.reports.length,
        0,
      );
      if (totalFetched < lastPage.total) {
        return totalFetched;
      }
      return undefined;
    },
    initialPageParam: 0,
  });

  const deleteMutation = useMutation({
    mutationFn: async (reportId: string) => {
      await apiRequest(`/api/report/${reportId}`, "DELETE");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/my-reports"] });
      toast({
        title: "Report Deleted",
        description: "The analysis report has been deleted.",
      });
    },
    onError: () => {
      toast({
        title: "Delete Failed",
        description: "Failed to delete the report. Please try again.",
        variant: "destructive",
      });
    },
  });

  const handleShare = useCallback(
    async (reportId: string) => {
      const shareUrl = `${window.location.origin}/report/${reportId}`;
      try {
        await navigator.clipboard.writeText(shareUrl);
        setCopiedId(reportId);
        setTimeout(() => setCopiedId(null), 2000);
        toast({
          title: "Link Copied",
          description: "Report link has been copied to clipboard.",
        });
      } catch {
        toast({
          title: "Copy Failed",
          description: "Failed to copy link. Please try again.",
          variant: "destructive",
        });
      }
    },
    [toast],
  );

  useEffect(() => {
    if (!loadMoreRef.current || !hasNextPage) return;

    observerRef.current = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && hasNextPage && !isFetchingNextPage) {
          fetchNextPage();
        }
      },
      { threshold: 0.1 },
    );

    observerRef.current.observe(loadMoreRef.current);

    return () => {
      observerRef.current?.disconnect();
    };
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  const allReports = data?.pages.flatMap((page) => page.reports) ?? [];

  const handleLinkClick = () => {
    if (isMobile && onClose) {
      onClose();
    }
  };

  if (isMobile) {
    if (!isOpen) {
      return null;
    }

    return (
      <>
        <div 
          className="fixed inset-0 bg-black/50 z-40 transition-opacity"
          onClick={onClose}
          data-testid="sidebar-backdrop"
        />
        <div className="fixed left-0 top-0 w-72 bg-white flex flex-col shadow-xl h-screen z-50 animate-in slide-in-from-left duration-300">
          <div className="h-[65px] px-3 border-b border-slate-200 flex items-center justify-between shrink-0">
            <Link
              href="/"
              className="flex items-center space-x-3 hover:opacity-80 transition-opacity"
              onClick={handleLinkClick}
            >
              {isLogoLoading ? (
                <div className="h-10 w-10 rounded bg-slate-200 animate-pulse" />
              ) : (
                <img
                  src={currentLogo}
                  alt="Gen Ready AI"
                  className="h-10 w-10 object-contain"
                  data-testid="sidebar-logo-mobile"
                  onError={() => setLogoError(true)}
                />
              )}
              <h1 className="text-lg font-bold text-slate-900">
                {getContent("header.title", "Gen Ready")}
              </h1>
            </Link>
            <Button
              variant="ghost"
              size="icon"
              onClick={onClose}
              className="h-8 w-8"
              data-testid="sidebar-close-button"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
          <div className="p-3 border-b border-slate-200">
            <h3 className="font-semibold text-sm text-slate-700 mb-2">Actions</h3>
            <Button
              variant="ghost"
              className="w-full justify-start gap-2 hover:bg-slate-100"
              data-testid="sidebar-new-analysis-mobile"
              asChild
            >
              <Link href="/" onClick={handleLinkClick}>
                <Plus className="h-4 w-4" />
                New analysis
              </Link>
            </Button>
          </div>
          <div className="p-3">
            <h3 className="font-semibold text-sm text-slate-700">
              Previous Reports
            </h3>
          </div>

          <ScrollArea className="flex-1 min-h-0">
            <div className="p-2 space-y-1">
              {isLoading ? (
                <div className="flex items-center justify-center py-8">
                  <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
                </div>
              ) : isError ? (
                <div className="text-center py-8 text-sm text-slate-500">
                  Failed to load reports
                </div>
              ) : allReports.length === 0 ? (
                <div className="text-center py-8">
                  <FileText className="h-8 w-8 mx-auto text-slate-300 mb-2" />
                  <p className="text-sm text-slate-500">No previous reports</p>
                </div>
              ) : (
                <>
                  {allReports.map((report) => {
                    const score = getOverallScore(report);
                    const isActive = report.id === jobId;

                    return (
                      <div
                        key={report.id}
                        className={cn(
                          "group rounded-lg transition-colors flex items-center p-2 gap-2",
                          isActive ? "bg-slate-200" : "hover:bg-slate-100",
                        )}
                        data-testid={`sidebar-report-mobile-${report.id}`}
                      >
                        <Link
                          href={`/report/${report.id}`}
                          className="flex-1 min-w-0 flex items-center gap-2"
                          onClick={handleLinkClick}
                        >
                          <span
                            className={cn(
                              "text-sm truncate flex-1",
                              isActive
                                ? "font-medium text-primary"
                                : "text-slate-700",
                            )}
                            title={report.url}
                          >
                            {formatUrl(report.url)}
                          </span>
                          {report.status === "complete" && score !== null ? (
                            <span
                              className={cn(
                                "text-xs font-semibold px-2 py-0.5 rounded shrink-0",
                                getScoreColor(score),
                              )}
                            >
                              {score}
                            </span>
                          ) : report.status === "processing" ||
                            report.status === "analyzing_ai" ? (
                            <Loader2 className="h-4 w-4 animate-spin text-slate-400 shrink-0" />
                          ) : report.status === "failed" ? (
                            <span className="text-xs text-red-500 shrink-0">
                              Failed
                            </span>
                          ) : null}
                        </Link>
                      </div>
                    );
                  })}
                  <div ref={loadMoreRef} className="py-2">
                    {isFetchingNextPage && (
                      <div className="flex items-center justify-center">
                        <Loader2 className="h-4 w-4 animate-spin text-slate-400" />
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </ScrollArea>

          {!isAuthenticated && (
            <div className="p-3 border-t border-slate-200 shrink-0">
              <Link href="/auth" onClick={handleLinkClick}>
                <div
                  className="flex items-center space-x-2 p-2 bg-primary/5 hover:bg-primary/10 rounded-lg transition-colors cursor-pointer"
                  data-testid="sidebar-signup-mobile"
                >
                  <UserPlus className="h-4 w-4 text-primary" />
                  <div>
                    <p className="text-sm font-medium text-slate-900">
                      Sign up to save history
                    </p>
                    <p className="text-xs text-slate-500">
                      Keep your reports across devices
                    </p>
                  </div>
                </div>
              </Link>
            </div>
          )}
        </div>
      </>
    );
  }

  if (isCollapsed) {
    return (
      <div className="w-14 border-r-2 border-slate-200 bg-white flex flex-col items-center shadow-sm h-screen sticky top-0 overflow-hidden">
        <Link
          href="/"
          className="h-[65px] border-b border-slate-200 w-full flex items-center justify-center shrink-0"
        >
          {isLogoLoading ? (
            <div className="h-10 w-10 rounded bg-slate-200 animate-pulse" />
          ) : (
            <img
              src={currentLogo}
              alt="Gen Ready AI"
              className="h-10 w-10 object-contain"
              data-testid="sidebar-logo-collapsed"
              onError={() => setLogoError(true)}
            />
          )}
        </Link>
        <Button
          variant="ghost"
          size="icon"
          onClick={onToggle}
          className="my-2"
          data-testid="sidebar-expand-button"
        >
          <ChevronRight className="h-4 w-4" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="mb-2 hover:bg-slate-100"
          data-testid="sidebar-new-analysis-collapsed"
          title="New analysis"
          asChild
        >
          <Link href="/">
            <Plus className="h-4 w-4" />
          </Link>
        </Button>
        <div className="flex flex-col gap-2 px-1 flex-1">
          {allReports.slice(0, 5).map((report) => (
            <Link
              key={report.id}
              href={`/report/${report.id}`}
              data-testid={`sidebar-report-collapsed-${report.id}`}
            >
              <div
                className={cn(
                  "w-8 h-8 rounded flex items-center justify-center text-xs font-medium cursor-pointer transition-colors",
                  report.id === jobId
                    ? "bg-primary text-white"
                    : "bg-white border hover:bg-slate-100",
                )}
              >
                {report.status === "complete" ? (
                  (getOverallScore(report) ?? "?")
                ) : (
                  <Loader2 className="h-3 w-3 animate-spin" />
                )}
              </div>
            </Link>
          ))}
        </div>

        {!isAuthenticated && (
          <div className="p-2 border-t border-slate-200 bg-white shrink-0">
            <Link href="/auth">
              <div
                className="flex items-center justify-center p-2 text-primary hover:bg-primary/10 rounded-lg transition-colors cursor-pointer"
                data-testid="sidebar-signup-collapsed"
              >
                <UserPlus className="h-5 w-5" />
              </div>
            </Link>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="w-72 border-r-2 border-slate-200 bg-white flex flex-col shadow-sm h-screen sticky top-0 overflow-hidden">
      <div className="h-[65px] px-3 border-b border-slate-200 flex items-center justify-between shrink-0">
        <Link
          href="/"
          className="flex items-center space-x-3 hover:opacity-80 transition-opacity"
        >
          {isLogoLoading ? (
            <div className="h-10 w-10 rounded bg-slate-200 animate-pulse" />
          ) : (
            <img
              src={currentLogo}
              alt="Gen Ready AI"
              className="h-10 w-10 object-contain"
              data-testid="sidebar-logo-expanded"
              onError={() => setLogoError(true)}
            />
          )}
          <h1 className="text-lg font-bold text-slate-900">
            {getContent("header.title", "Gen Ready")}
          </h1>
        </Link>
        <Button
          variant="ghost"
          size="icon"
          onClick={onToggle}
          className="h-8 w-8"
          data-testid="sidebar-collapse-button"
        >
          <ChevronLeft className="h-4 w-4" />
        </Button>
      </div>
      <div className="p-3 border-b border-slate-200">
        <h3 className="font-semibold text-sm text-slate-700 mb-2">Actions</h3>
        <Button
          variant="ghost"
          className="w-full justify-start gap-2 hover:bg-slate-100"
          data-testid="sidebar-new-analysis"
          asChild
        >
          <Link href="/">
            <Plus className="h-4 w-4" />
            New analysis
          </Link>
        </Button>
      </div>
      <div className="p-3">
        <h3 className="font-semibold text-sm text-slate-700">
          Previous Reports
        </h3>
      </div>

      <ScrollArea className="flex-1 min-h-0">
        <div className="p-2 space-y-1">
          {isLoading ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
            </div>
          ) : isError ? (
            <div className="text-center py-8 text-sm text-slate-500">
              Failed to load reports
            </div>
          ) : allReports.length === 0 ? (
            <div className="text-center py-8">
              <FileText className="h-8 w-8 mx-auto text-slate-300 mb-2" />
              <p className="text-sm text-slate-500">No previous reports</p>
            </div>
          ) : (
            <>
              {allReports.map((report) => {
                const score = getOverallScore(report);
                const isActive = report.id === jobId;

                return (
                  <div
                    key={report.id}
                    className={cn(
                      "group rounded-lg transition-colors flex items-center p-2 gap-2",
                      isActive ? "bg-slate-200" : "hover:bg-slate-100",
                    )}
                    data-testid={`sidebar-report-${report.id}`}
                  >
                    <Link
                      href={`/report/${report.id}`}
                      className="flex-1 min-w-0 flex items-center gap-2"
                    >
                      <span
                        className={cn(
                          "text-sm truncate flex-1",
                          isActive
                            ? "font-medium text-primary"
                            : "text-slate-700",
                        )}
                        title={report.url}
                      >
                        {formatUrl(report.url)}
                      </span>
                      {report.status === "complete" && score !== null ? (
                        <span
                          className={cn(
                            "text-xs font-semibold px-2 py-0.5 rounded shrink-0",
                            getScoreColor(score),
                          )}
                        >
                          {score}
                        </span>
                      ) : report.status === "processing" ||
                        report.status === "analyzing_ai" ? (
                        <Loader2 className="h-4 w-4 animate-spin text-slate-400 shrink-0" />
                      ) : report.status === "failed" ? (
                        <span className="text-xs text-red-500 shrink-0">
                          Failed
                        </span>
                      ) : null}
                    </Link>
                    <div className="opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-6 w-6"
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                            }}
                            data-testid={`report-actions-${report.id}`}
                          >
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent
                          align="end"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <DropdownMenuItem
                            onClick={(e) => {
                              e.preventDefault();
                              handleShare(report.id);
                            }}
                            data-testid={`share-report-${report.id}`}
                          >
                            {copiedId === report.id ? (
                              <Check className="h-4 w-4 mr-2 text-emerald-600" />
                            ) : (
                              <Share2 className="h-4 w-4 mr-2" />
                            )}
                            {copiedId === report.id ? "Copied!" : "Share"}
                          </DropdownMenuItem>
                          <AlertDialog>
                            <AlertDialogTrigger asChild>
                              <DropdownMenuItem
                                className="text-red-600 focus:text-red-600"
                                onSelect={(e) => e.preventDefault()}
                                data-testid={`delete-report-${report.id}`}
                              >
                                <Trash2 className="h-4 w-4 mr-2" />
                                Delete
                              </DropdownMenuItem>
                            </AlertDialogTrigger>
                            <AlertDialogContent>
                              <AlertDialogHeader>
                                <AlertDialogTitle>
                                  Delete Report?
                                </AlertDialogTitle>
                                <AlertDialogDescription>
                                  This will permanently delete the analysis
                                  report for "{formatUrl(report.url)}". This
                                  action cannot be undone.
                                </AlertDialogDescription>
                              </AlertDialogHeader>
                              <AlertDialogFooter>
                                <AlertDialogCancel>Cancel</AlertDialogCancel>
                                <AlertDialogAction
                                  className="bg-red-600 hover:bg-red-700"
                                  onClick={() =>
                                    deleteMutation.mutate(report.id)
                                  }
                                  data-testid={`confirm-delete-${report.id}`}
                                >
                                  Delete
                                </AlertDialogAction>
                              </AlertDialogFooter>
                            </AlertDialogContent>
                          </AlertDialog>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </div>
                );
              })}
              <div ref={loadMoreRef} className="py-2">
                {isFetchingNextPage && (
                  <div className="flex items-center justify-center">
                    <Loader2 className="h-4 w-4 animate-spin text-slate-400" />
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </ScrollArea>

      {!isAuthenticated && (
        <div className="p-3 border-t border-slate-200 shrink-0">
          <Link href="/auth">
            <div
              className="flex items-center space-x-2 p-2 bg-primary/5 hover:bg-primary/10 rounded-lg transition-colors cursor-pointer"
              data-testid="sidebar-signup-expanded"
            >
              <UserPlus className="h-4 w-4 text-primary" />
              <div>
                <p className="text-sm font-medium text-slate-900">
                  Sign up to save history
                </p>
                <p className="text-xs text-slate-500">
                  Keep your reports across devices
                </p>
              </div>
            </div>
          </Link>
        </div>
      )}
    </div>
  );
}
