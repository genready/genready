import { useInfiniteQuery, useMutation } from '@tanstack/react-query';
import { useCallback, useRef, useEffect, useState, useMemo } from 'react';
import { Link, useRoute } from 'wouter';
import { AddDomainModal } from './add-domain-modal';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Button } from '@/components/ui/button';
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
  PanelLeftOpen,
  PanelLeftClose,
  Globe,
  Clock,
  Calendar,
  History,
  User,
  Settings,
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { apiRequest, queryClient } from '@/lib/queryClient';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { useAuth } from '@/hooks/use-auth';
import { calculateTotalAIReadinessScore } from '@/lib/scoring';
import type { AnalysisReport } from '@shared/schemas/reports';
import logoImage from '@assets/genready-ai-logo-150px_1764620632963.png';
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
} from '@/components/ui/alert-dialog';

import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';

interface ReportsResponse {
  reports: AnalysisReport[];
  total: number;
}

function formatUrl(url: string): string {
  try {
    const parsed = new URL(url);
    let formatted = parsed.hostname + parsed.pathname;
    if (formatted.endsWith('/')) {
      formatted = formatted.slice(0, -1);
    }
    if (formatted.length > 35) {
      formatted = formatted.substring(0, 32) + '...';
    }
    return formatted;
  } catch {
    return url.substring(0, 35);
  }
}

function subpathOrEmpty(url: string): string {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname + parsed.search;
    if (!path || path === '/') return '';
    return path.length > 32 ? path.substring(0, 29) + '...' : path;
  } catch {
    return '';
  }
}

function getOverallScore(report: AnalysisReport): number | null {
  if (report.status !== 'complete') return null;
  const scores = report.finalScores as any;
  if (typeof scores?.overall === 'number') return scores.overall;
  if (typeof scores?.overall_score === 'number') return Math.round(scores.overall_score);
  try {
    return calculateTotalAIReadinessScore(report);
  } catch {
    return null;
  }
}

function getScoreColor(score: number): string {
  if (score >= 85) return 'text-emerald-600 bg-emerald-50';
  if (score >= 50) return 'text-amber-600 bg-amber-50';
  return 'text-red-600 bg-red-50';
}

function getScoreBorderColor(score: number): string {
  if (score >= 85) return 'border-l-emerald-500';
  if (score >= 50) return 'border-l-amber-500';
  return 'border-l-red-500';
}

function getDomainInitial(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.hostname.charAt(0).toUpperCase();
  } catch {
    return '?';
  }
}

function getDomainName(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

type DateGroup = 'today' | 'yesterday' | 'thisWeek' | 'thisMonth' | 'older';

function getDateGroup(date: Date | string | null): DateGroup {
  if (!date) return 'older';
  const reportDate = new Date(date);
  const now = new Date();

  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const tomorrowStart = new Date(todayStart);
  tomorrowStart.setDate(tomorrowStart.getDate() + 1);

  const yesterdayStart = new Date(todayStart);
  yesterdayStart.setDate(yesterdayStart.getDate() - 1);

  const weekAgoStart = new Date(todayStart);
  weekAgoStart.setDate(weekAgoStart.getDate() - 7);

  const monthAgoStart = new Date(todayStart);
  monthAgoStart.setDate(monthAgoStart.getDate() - 30);

  if (reportDate >= todayStart && reportDate < tomorrowStart) return 'today';
  if (reportDate >= yesterdayStart && reportDate < todayStart) return 'yesterday';
  if (reportDate >= weekAgoStart && reportDate < yesterdayStart) return 'thisWeek';
  if (reportDate >= monthAgoStart && reportDate < weekAgoStart) return 'thisMonth';
  return 'older';
}

const dateGroupLabels: Record<DateGroup, { label: string; icon: typeof Clock }> = {
  today: { label: 'Today', icon: Clock },
  yesterday: { label: 'Yesterday', icon: History },
  thisWeek: { label: 'This Week', icon: Calendar },
  thisMonth: { label: 'This Month', icon: Calendar },
  older: { label: 'Older', icon: History },
};

interface GroupedReports {
  group: DateGroup;
  reports: AnalysisReport[];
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
  const [, routeParams] = useRoute('/report/:jobId');
  const jobId = routeParams?.jobId;
  const { toast } = useToast();
  const { isAuthenticated, user } = useAuth();
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [addDomainOpen, setAddDomainOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const observerRef = useRef<IntersectionObserver | null>(null);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);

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

  // Include jobId in the query key so the sidebar refetches whenever
  // the user navigates to a new report (e.g. after starting an analysis)
  const { data, fetchNextPage, hasNextPage, isFetchingNextPage, isLoading, isError } =
    useInfiniteQuery({
      queryKey: ['/api/my-reports', jobId],
      queryFn: async ({ pageParam = 0 }) => {
        const response = await apiRequest(`/api/my-reports?limit=20&offset=${pageParam}`, 'GET');
        return response.json() as Promise<ReportsResponse>;
      },
      getNextPageParam: (lastPage, allPages) => {
        const totalFetched = allPages.reduce((sum, page) => sum + page.reports.length, 0);
        if (totalFetched < lastPage.total) {
          return totalFetched;
        }
        return undefined;
      },
      initialPageParam: 0,
    });

  const deleteMutation = useMutation({
    mutationFn: async (reportId: string) => {
      await apiRequest(`/api/report/${reportId}`, 'DELETE');
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/my-reports'] });
      toast({
        title: 'Report Deleted',
        description: 'The analysis report has been deleted.',
      });
    },
    onError: () => {
      toast({
        title: 'Delete Failed',
        description: 'Failed to delete the report. Please try again.',
        variant: 'destructive',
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
          title: 'Link Copied',
          description: 'Report link has been copied to clipboard.',
        });
      } catch {
        toast({
          title: 'Copy Failed',
          description: 'Failed to copy link. Please try again.',
          variant: 'destructive',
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

  const filteredReports = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return allReports;
    return allReports.filter((r) => r.url.toLowerCase().includes(q));
  }, [allReports, searchQuery]);

  const groupedReports = useMemo(() => {
    const groups: Record<DateGroup, AnalysisReport[]> = {
      today: [],
      yesterday: [],
      thisWeek: [],
      thisMonth: [],
      older: [],
    };

    filteredReports.forEach((report) => {
      const group = getDateGroup(report.createdAt);
      groups[group].push(report);
    });

    const result: GroupedReports[] = [];
    const groupOrder: DateGroup[] = ['today', 'yesterday', 'thisWeek', 'thisMonth', 'older'];

    groupOrder.forEach((group) => {
      if (groups[group].length > 0) {
        result.push({ group, reports: groups[group] });
      }
    });

    return result;
  }, [filteredReports]);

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
              <img
                src={logoImage}
                alt="Gen Ready AI"
                className="h-10 w-10 object-contain"
                data-testid="sidebar-logo-mobile"
              />
              <h1 className="text-lg font-bold text-slate-900">Gen Ready</h1>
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
            {isAuthenticated && (
              <Button
                variant="ghost"
                className="w-full justify-start gap-2 hover:bg-slate-100"
                data-testid="sidebar-add-domain-mobile"
                onClick={() => {
                  setAddDomainOpen(true);
                  if (onClose) onClose();
                }}
              >
                <Globe className="h-4 w-4" />
                Add domain
              </Button>
            )}
          </div>
          <div className="p-3">
            <h3 className="font-semibold text-sm text-slate-700 mb-2">Previous Reports</h3>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by URL…"
              className="w-full text-sm border border-slate-200 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-blue-300"
              data-testid="sidebar-search-mobile"
            />
          </div>

          <ScrollArea className="flex-1 min-h-0">
            <div className="px-2 pb-2">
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
                  <Globe className="h-10 w-10 mx-auto text-slate-200 mb-3" />
                  <p className="text-sm font-medium text-slate-500">No reports yet</p>
                  <p className="text-xs text-slate-400 mt-1">Start by analyzing a website</p>
                </div>
              ) : filteredReports.length === 0 ? (
                <div className="text-center py-8">
                  <p className="text-sm font-medium text-slate-500">No matches</p>
                  <p className="text-xs text-slate-400 mt-1">Try a different search term</p>
                </div>
              ) : (
                <>
                  {groupedReports.map(({ group, reports }) => {
                    const GroupIcon = dateGroupLabels[group].icon;
                    return (
                      <div key={group} className="mb-4">
                        <div className="flex items-center gap-2 px-2 py-1.5 mb-1">
                          <GroupIcon className="h-3.5 w-3.5 text-slate-400" />
                          <span className="text-xs font-medium text-slate-500 uppercase tracking-wide">
                            {dateGroupLabels[group].label}
                          </span>
                        </div>
                        <div className="space-y-1">
                          {reports.map((report) => {
                            const score = getOverallScore(report);
                            const isActive = report.id === jobId;
                            const initial = getDomainInitial(report.url);
                            const domain = getDomainName(report.url);

                            return (
                              <Link
                                key={report.id}
                                href={`/report/${report.id}`}
                                onClick={handleLinkClick}
                                className="block"
                              >
                                <div
                                  className={cn(
                                    'group rounded-lg transition-all duration-200 p-2.5',
                                    isActive ? 'bg-slate-100' : 'hover:bg-slate-50',
                                  )}
                                  data-testid={`sidebar-report-mobile-${report.id}`}
                                >
                                  <div className="flex items-center gap-3">
                                    <div
                                      className={cn(
                                        'w-8 h-8 rounded-lg flex items-center justify-center text-sm font-bold shrink-0 transition-colors',
                                        isActive
                                          ? 'bg-primary text-white'
                                          : 'bg-gradient-to-br from-slate-100 to-slate-200 text-slate-600 group-hover:from-slate-200 group-hover:to-slate-300',
                                      )}
                                    >
                                      {initial}
                                    </div>
                                    <div className="flex-1 min-w-0">
                                      <div className="flex items-center gap-2">
                                        <span
                                          className={cn(
                                            'text-sm truncate',
                                            isActive
                                              ? 'font-semibold text-primary'
                                              : 'font-medium text-slate-700',
                                          )}
                                          title={report.url}
                                        >
                                          {domain}
                                        </span>
                                        {report.status === 'complete' && score !== null && (
                                          <span
                                            className={cn(
                                              'text-xs font-bold px-1.5 py-0.5 rounded shrink-0',
                                              getScoreColor(score),
                                            )}
                                          >
                                            {score}
                                          </span>
                                        )}
                                      </div>
                                      <div className="flex items-center gap-1.5 mt-0.5 min-h-[1rem]">
                                        {report.status === 'processing' ||
                                        report.status === 'analyzing_ai' ? (
                                          <div className="flex items-center gap-1 text-xs text-blue-600">
                                            <Loader2 className="h-3 w-3 animate-spin" />
                                            <span>Analyzing...</span>
                                          </div>
                                        ) : report.status === 'failed' ? (
                                          <span className="text-xs text-red-500 font-medium">
                                            Analysis failed
                                          </span>
                                        ) : subpathOrEmpty(report.url) ? (
                                          <span className="text-xs text-slate-400 truncate">
                                            {subpathOrEmpty(report.url)}
                                          </span>
                                        ) : null}
                                      </div>
                                    </div>
                                  </div>
                                </div>
                              </Link>
                            );
                          })}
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
            <div className="p-3 border-t border-slate-200 shrink-0 bg-gradient-to-t from-slate-50 to-white">
              <Link href="/auth" onClick={handleLinkClick}>
                <div
                  className="flex items-center gap-3 p-3 bg-gradient-to-r from-primary/5 to-primary/10 hover:from-primary/10 hover:to-primary/15 rounded-xl transition-all duration-200 cursor-pointer border border-primary/10"
                  data-testid="sidebar-signup-mobile"
                >
                  <div className="w-9 h-9 rounded-lg bg-primary/20 flex items-center justify-center">
                    <UserPlus className="h-4 w-4 text-primary" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-slate-900">Sign up to save</p>
                    <p className="text-xs text-slate-500">Keep reports across devices</p>
                  </div>
                </div>
              </Link>
            </div>
          )}
        </div>
        <AddDomainModal
          open={addDomainOpen}
          onClose={() => setAddDomainOpen(false)}
          onAdded={() => setAddDomainOpen(false)}
        />
      </>
    );
  }

  return (
    <TooltipProvider delayDuration={0}>
      <div
        className={cn(
          'bg-white flex flex-col h-screen sticky top-0 overflow-hidden border-r border-slate-200 transition-all duration-300 ease-in-out',
          isCollapsed ? 'w-14 items-center' : 'w-72 shadow-sm',
        )}
      >
        {isCollapsed ? (
          <>
            <div className="h-[65px] w-full flex items-center justify-center shrink-0 group relative">
              <Tooltip>
                <TooltipTrigger asChild>
                  <div
                    className="p-2 rounded-lg cursor-pointer transition-colors hover:bg-slate-100"
                    onClick={onToggle}
                    data-testid="sidebar-expand-button"
                  >
                    <img
                      src={logoImage}
                      alt="Gen Ready AI"
                      className="h-8 w-8 object-contain group-hover:hidden"
                      data-testid="sidebar-logo-collapsed"
                    />
                    <PanelLeftOpen className="h-6 w-6 text-slate-700 hidden group-hover:block" />
                  </div>
                </TooltipTrigger>
                <TooltipContent side="right">
                  <p>Open sidebar</p>
                </TooltipContent>
              </Tooltip>
            </div>

            <div className="py-2 w-full flex flex-col items-center gap-1">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Link href="/" className="group relative">
                    <div
                      className="p-2 rounded-lg cursor-pointer transition-colors hover:bg-slate-100"
                      data-testid="sidebar-new-analysis-collapsed"
                    >
                      <Plus className="h-5 w-5 text-slate-600" />
                    </div>
                  </Link>
                </TooltipTrigger>
                <TooltipContent side="right">
                  <p>New analysis</p>
                </TooltipContent>
              </Tooltip>
            </div>
          </>
        ) : (
          <>
            <div className="h-[65px] px-3 border-b border-slate-200 flex items-center justify-between shrink-0">
              <Link
                href="/"
                className="flex items-center space-x-3 hover:opacity-80 transition-opacity"
              >
                <img
                  src={logoImage}
                  alt="Gen Ready AI"
                  className="h-10 w-10 object-contain"
                  data-testid="sidebar-logo-expanded"
                />
                <h1 className="text-lg font-bold text-slate-900">Gen Ready</h1>
              </Link>
              <div
                className="p-2 rounded-lg cursor-pointer transition-colors hover:bg-slate-100"
                onClick={onToggle}
                data-testid="sidebar-collapse-button"
                title="Close sidebar"
              >
                <PanelLeftClose className="h-6 w-6 text-slate-600" />
              </div>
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
              {isAuthenticated && (
                <Button
                  variant="ghost"
                  className="w-full justify-start gap-2 hover:bg-slate-100"
                  data-testid="sidebar-add-domain"
                  onClick={() => setAddDomainOpen(true)}
                >
                  <Globe className="h-4 w-4" />
                  Add domain
                </Button>
              )}
            </div>
            <div className="p-3">
              <h3 className="font-semibold text-sm text-slate-700 mb-2">Reports</h3>
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by URL…"
                className="w-full text-sm border border-slate-200 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-blue-300"
                data-testid="sidebar-search"
              />
            </div>

            <ScrollArea className="flex-1 min-h-0">
              <div className="px-2 pb-2 pr-3">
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
                    <Globe className="h-10 w-10 mx-auto text-slate-200 mb-3" />
                    <p className="text-sm font-medium text-slate-500">No reports yet</p>
                    <p className="text-xs text-slate-400 mt-1">Start by analyzing a website</p>
                  </div>
                ) : filteredReports.length === 0 ? (
                  <div className="text-center py-8">
                    <p className="text-sm font-medium text-slate-500">No matches</p>
                    <p className="text-xs text-slate-400 mt-1">Try a different search term</p>
                  </div>
                ) : (
                  <>
                    {groupedReports.map(({ group, reports }) => {
                      const GroupIcon = dateGroupLabels[group].icon;
                      return (
                        <div key={group} className="mb-4">
                          <div className="flex items-center gap-2 px-2 py-1.5 mb-1">
                            <GroupIcon className="h-3.5 w-3.5 text-slate-400" />
                            <span className="text-xs font-medium text-slate-500 uppercase tracking-wide">
                              {dateGroupLabels[group].label}
                            </span>
                          </div>
                          <div className="space-y-1">
                            {reports.map((report) => {
                              const score = getOverallScore(report);
                              const isActive = report.id === jobId;
                              const initial = getDomainInitial(report.url);
                              const domain = getDomainName(report.url);

                              return (
                                <div
                                  key={report.id}
                                  className={cn(
                                    'group rounded-lg transition-all duration-200 p-2.5 overflow-hidden',
                                    isActive ? 'bg-slate-100' : 'hover:bg-slate-50',
                                  )}
                                  data-testid={`sidebar-report-${report.id}`}
                                >
                                  <div className="flex items-center gap-2">
                                    <Link
                                      href={`/report/${report.id}`}
                                      className="flex items-center gap-2 flex-1 min-w-0"
                                    >
                                      <div
                                        className={cn(
                                          'w-7 h-7 rounded-md flex items-center justify-center text-xs font-bold shrink-0 transition-colors',
                                          report.status === 'complete' && score !== null
                                            ? getScoreColor(score)
                                            : isActive
                                              ? 'bg-primary text-white'
                                              : 'bg-slate-200 text-slate-500',
                                        )}
                                      >
                                        {report.status === 'complete' && score !== null
                                          ? score
                                          : initial}
                                      </div>
                                      <div className="flex-1 min-w-0">
                                        <div className="flex items-center">
                                          <span
                                            className={cn(
                                              'text-sm truncate',
                                              isActive
                                                ? 'font-semibold text-primary'
                                                : 'font-medium text-slate-700',
                                            )}
                                            title={report.url}
                                          >
                                            {domain}
                                          </span>
                                        </div>
                                        <div className="flex items-center gap-1.5 mt-0.5 min-h-[1rem]">
                                          {report.status === 'processing' ||
                                          report.status === 'analyzing_ai' ? (
                                            <div className="flex items-center gap-1 text-xs text-blue-600">
                                              <Loader2 className="h-3 w-3 animate-spin" />
                                              <span>Analyzing...</span>
                                            </div>
                                          ) : report.status === 'failed' ? (
                                            <span className="text-xs text-red-500 font-medium">
                                              Analysis failed
                                            </span>
                                          ) : subpathOrEmpty(report.url) ? (
                                            <span className="text-xs text-slate-400 truncate">
                                              {subpathOrEmpty(report.url)}
                                            </span>
                                          ) : null}
                                        </div>
                                      </div>
                                    </Link>
                                    <div className="opacity-0 group-hover:opacity-100 transition-opacity shrink-0 ml-auto">
                                      <DropdownMenu>
                                        <DropdownMenuTrigger asChild>
                                          <Button
                                            variant="ghost"
                                            size="icon"
                                            className="h-7 w-7 hover:bg-slate-200 rounded-md"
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
                                            {copiedId === report.id ? 'Copied!' : 'Share'}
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
                                                <AlertDialogTitle>Delete Report?</AlertDialogTitle>
                                                <AlertDialogDescription>
                                                  This will permanently delete the analysis report
                                                  for "{formatUrl(report.url)}". This action cannot
                                                  be undone.
                                                </AlertDialogDescription>
                                              </AlertDialogHeader>
                                              <AlertDialogFooter>
                                                <AlertDialogCancel>Cancel</AlertDialogCancel>
                                                <AlertDialogAction
                                                  className="bg-red-600 hover:bg-red-700"
                                                  onClick={() => deleteMutation.mutate(report.id)}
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
                                </div>
                              );
                            })}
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
              <div className="p-3 border-t border-slate-200 shrink-0 bg-gradient-to-t from-slate-50 to-white">
                <Link href="/auth">
                  <div
                    className="flex items-center gap-3 p-3 bg-gradient-to-r from-primary/5 to-primary/10 hover:from-primary/10 hover:to-primary/15 rounded-xl transition-all duration-200 cursor-pointer border border-primary/10"
                    data-testid="sidebar-signup-expanded"
                  >
                    <div className="w-9 h-9 rounded-lg bg-primary/20 flex items-center justify-center">
                      <UserPlus className="h-4 w-4 text-primary" />
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-slate-900">Sign up to save</p>
                      <p className="text-xs text-slate-500">Keep reports across devices</p>
                    </div>
                  </div>
                </Link>
              </div>
            )}

            {isAuthenticated && user && (
              <div className="p-3 border-t border-slate-200 shrink-0 bg-gradient-to-t from-slate-50 to-white">
                <Link href="/profile">
                  <div
                    className="flex items-center gap-3 p-3 bg-gradient-to-r from-primary/5 to-primary/10 hover:from-primary/10 hover:to-primary/15 rounded-xl transition-all duration-200 cursor-pointer border border-primary/10"
                    data-testid="sidebar-user-profile"
                  >
                    <div className="w-9 h-9 rounded-lg bg-primary/20 flex items-center justify-center overflow-hidden">
                      {user.avatar ? (
                        <img
                          src={user.avatar}
                          alt={user.name}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <User className="h-4 w-4 text-primary" />
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-semibold text-slate-900 truncate">{user.name}</p>
                      <p className="text-xs text-slate-500">View profile settings</p>
                    </div>
                    <Settings className="h-4 w-4 text-slate-400" />
                  </div>
                </Link>
              </div>
            )}
          </>
        )}
      </div>
      <AddDomainModal
        open={addDomainOpen}
        onClose={() => setAddDomainOpen(false)}
        onAdded={() => setAddDomainOpen(false)}
      />
    </TooltipProvider>
  );
}
