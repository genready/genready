import { useInfiniteQuery, useMutation } from '@tanstack/react-query';
import { useCallback, useRef, useEffect, useState, useMemo } from 'react';
import { Link, useRoute, useLocation } from 'wouter';
import { AddDomainModal } from './add-domain-modal';
import { DomainUpgradePrompt } from './domain-upgrade-prompt';
import { SidebarDomainsSection } from './sidebar-domains-section';
import { SidebarClientsLink } from './sidebar-clients-link';
import { hostnameOf } from '@/lib/sidebar-domains';
import { reportRowLabel } from '@/lib/sidebar-report-label';
import { getScoreColor } from '@/lib/score-color';
import { activeSiteCount, canAddSite } from '@/lib/add-domain-errors';
import { useUsage } from '@/hooks/use-usage';
import { useDomainsList } from '@/hooks/use-domains';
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
import { calculateTotalAIReadinessScore } from '@shared/scoring';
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
import { scoreBand, type ScoreBand } from '@shared/scoreBands';
import { CloudOnly } from '@/components/cloud-only';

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

// Radix wraps the viewport content in `display: table; min-width: 100%`,
// which grows to fit its widest row, so `truncate` never engages and long
// rows run past the sidebar edge. Forcing it to a block keeps rows inside.
const reportScrollAreaClass = 'flex-1 min-h-0 [&_[data-radix-scroll-area-viewport]>div]:!block';

function ReportRowText({ url, isActive }: { url: string; isActive: boolean }) {
  const { path, domain } = reportRowLabel(url);
  return (
    <div className="flex-1 min-w-0 overflow-hidden whitespace-nowrap fade-end">
      <span
        className={cn(
          'text-sm',
          isActive ? 'font-semibold text-primary' : 'font-medium text-slate-700',
        )}
      >
        {path ?? domain}
      </span>
      {path && <span className="ml-1.5 text-xs text-slate-500">{domain}</span>}
    </div>
  );
}

interface StatusBadgeProps {
  status: string;
  score: number | null;
  initial: string;
  isActive: boolean;
  size?: 'sm' | 'md';
}

function ReportStatusBadge({ status, score, initial, isActive, size = 'md' }: StatusBadgeProps) {
  const box = size === 'sm' ? 'w-7 h-7 rounded-md text-xs' : 'w-8 h-8 rounded-lg text-sm';
  const base = `${box} flex items-center justify-center font-bold shrink-0 transition-colors`;

  if (status === 'failed') {
    return (
      <div
        className={cn(base, 'bg-red-50 text-red-600 border border-red-100')}
        aria-label="Analysis failed"
      >
        !
      </div>
    );
  }

  if (status === 'processing' || status === 'analyzing_ai' || status === 'analyzing') {
    return (
      <div className={cn(base, 'bg-blue-50 text-blue-600')} aria-label="Analyzing">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
      </div>
    );
  }

  if (status === 'complete' && score !== null) {
    return <div className={cn(base, getScoreColor(score))}>{score}</div>;
  }

  return (
    <div
      className={cn(
        base,
        isActive
          ? 'bg-primary text-white'
          : 'bg-gradient-to-br from-slate-100 to-slate-200 text-slate-600',
      )}
    >
      {initial}
    </div>
  );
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

const SCORE_BORDER: Record<ScoreBand, string> = {
  pass: 'border-l-emerald-500',
  fair: 'border-l-amber-500',
  fail: 'border-l-red-500',
};

function getScoreBorderColor(score: number): string {
  return SCORE_BORDER[scoreBand(score)];
}

function getDomainInitial(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.hostname.charAt(0).toUpperCase();
  } catch {
    return '?';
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
  const { isAuthenticated, user, account } = useAuth();
  const { data: usage } = useUsage();
  const { data: domainsData } = useDomainsList(isAuthenticated);
  const [, navigate] = useLocation();
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [addDomainOpen, setAddDomainOpen] = useState(false);
  const [upgradePromptOpen, setUpgradePromptOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const canAddDomain = canAddSite(usage?.plan, activeSiteCount(domainsData?.domains), {
    trialEndsAt: user?.trialEndsAt,
  });

  function handleAddDomainClick() {
    if (!canAddDomain) {
      setUpgradePromptOpen(true);
      return;
    }
    setAddDomainOpen(true);
  }

  function handleDomainAdded(domainId: string, siteAnalysisId: string | null) {
    setAddDomainOpen(false);
    if (siteAnalysisId) {
      navigate(`/domains/${domainId}/analyze?sa=${siteAnalysisId}`);
    } else {
      navigate(`/domains/${domainId}`);
    }
  }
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

  // The search filters the loaded reports, so an older report on page 3 was
  // "not found". Load the rest while a search is active.
  // shortcut: one request per 20 reports; move the search to /api/my-reports if histories pass ~500.
  useEffect(() => {
    if (searchQuery.trim() && hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [searchQuery, hasNextPage, isFetchingNextPage, fetchNextPage]);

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
  const currentHostname = hostnameOf(allReports.find((r) => r.id === jobId)?.url);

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
            {/* `~` escapes the /dashboard nest base: the logo opens the homepage. */}
            <Link
              href="~/"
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
            <Button
              variant="ghost"
              className="w-full justify-start gap-2 text-blue-600 hover:text-blue-700 hover:bg-blue-50"
              data-testid="sidebar-new-analysis-mobile"
              asChild
            >
              <Link href="/" onClick={handleLinkClick}>
                <Plus className="h-4 w-4" />
                Analyze a page
              </Link>
            </Button>
          </div>
          {isAuthenticated && (
            <SidebarDomainsSection
              currentHostname={currentHostname}
              onAddDomain={() => {
                handleAddDomainClick();
                if (onClose) onClose();
              }}
              onNavigate={handleLinkClick}
              testIdSuffix="-mobile"
            />
          )}
          {isAuthenticated && (
            <SidebarClientsLink account={account} variant="row" onNavigate={handleLinkClick} />
          )}
          <div className="p-3">
            <h3 className="font-semibold text-sm text-slate-700 mb-2">Page reports</h3>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by URL…"
              className="w-full text-sm border border-slate-200 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-blue-300"
              data-testid="sidebar-search-mobile"
            />
          </div>

          <ScrollArea className={reportScrollAreaClass}>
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
                  <p className="text-xs text-slate-500 mt-1">Analyze your first page</p>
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
                                  title={
                                    report.status === 'failed'
                                      ? `${report.url} - Analysis failed`
                                      : report.url
                                  }
                                >
                                  <div className="flex items-center gap-3">
                                    <ReportStatusBadge
                                      status={report.status}
                                      score={score}
                                      initial={initial}
                                      isActive={isActive}
                                    />
                                    <ReportRowText url={report.url} isActive={isActive} />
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
            <CloudOnly>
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
            </CloudOnly>
          )}
        </div>
        <AddDomainModal
          open={addDomainOpen}
          onClose={() => setAddDomainOpen(false)}
          onAdded={handleDomainAdded}
        />
        <DomainUpgradePrompt
          open={upgradePromptOpen}
          onOpenChange={setUpgradePromptOpen}
          plan={usage?.plan}
          trialEndsAt={user?.trialEndsAt}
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
                  <p>Analyze a page</p>
                </TooltipContent>
              </Tooltip>
              {isAuthenticated && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Link href="/domains" aria-label="Site reports">
                      <div
                        className="p-2 rounded-lg cursor-pointer transition-colors hover:bg-slate-100"
                        data-testid="sidebar-domains-collapsed"
                      >
                        <Globe className="h-5 w-5 text-slate-600" />
                      </div>
                    </Link>
                  </TooltipTrigger>
                  <TooltipContent side="right">
                    <p>Site reports</p>
                  </TooltipContent>
                </Tooltip>
              )}
              {isAuthenticated && <SidebarClientsLink account={account} variant="icon" />}
            </div>
          </>
        ) : (
          <>
            <div className="h-[65px] px-3 border-b border-slate-200 flex items-center justify-between shrink-0">
              {/* `~` escapes the /dashboard nest base: the logo opens the homepage. */}
              <Link
                href="~/"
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
              <Button
                variant="ghost"
                className="w-full justify-start gap-2 text-blue-600 hover:text-blue-700 hover:bg-blue-50"
                data-testid="sidebar-new-analysis"
                asChild
              >
                <Link href="/">
                  <Plus className="h-4 w-4" />
                  Analyze a page
                </Link>
              </Button>
            </div>
            {isAuthenticated && (
              <SidebarDomainsSection
                currentHostname={currentHostname}
                onAddDomain={handleAddDomainClick}
              />
            )}
            {isAuthenticated && <SidebarClientsLink account={account} variant="row" />}
            <div className="p-3">
              <h3 className="font-semibold text-sm text-slate-700 mb-2">Page reports</h3>
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by URL…"
                className="w-full text-sm border border-slate-200 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-blue-300"
                data-testid="sidebar-search"
              />
            </div>

            <ScrollArea className={reportScrollAreaClass}>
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
                    <p className="text-xs text-slate-500 mt-1">Analyze your first page</p>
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

                              return (
                                <div
                                  key={report.id}
                                  className={cn(
                                    'group relative rounded-lg transition-all duration-200 p-2.5 overflow-hidden',
                                    isActive ? 'bg-slate-100' : 'hover:bg-slate-50',
                                  )}
                                  data-testid={`sidebar-report-${report.id}`}
                                >
                                  <div className="flex items-center gap-2">
                                    <Tooltip delayDuration={400}>
                                      <TooltipTrigger asChild>
                                        <Link
                                          href={`/report/${report.id}`}
                                          className="flex items-center gap-2 flex-1 min-w-0"
                                        >
                                          <ReportStatusBadge
                                            status={report.status}
                                            score={score}
                                            initial={initial}
                                            isActive={isActive}
                                            size="sm"
                                          />
                                          <ReportRowText url={report.url} isActive={isActive} />
                                        </Link>
                                      </TooltipTrigger>
                                      <TooltipContent
                                        side="right"
                                        sideOffset={12}
                                        className="max-w-sm break-all"
                                      >
                                        <p>{report.url}</p>
                                        {report.status === 'failed' && (
                                          <p className="text-red-500">Analysis failed</p>
                                        )}
                                      </TooltipContent>
                                    </Tooltip>
                                    {/* Overlays the faded end of the label instead of reserving width, so
                                        the text runs the full row. Stays up while its menu is open or focused. */}
                                    <div
                                      className={cn(
                                        'absolute right-1.5 top-1/2 -translate-y-1/2 pl-6 rounded-r-md bg-gradient-to-l from-55% to-transparent opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 has-[[data-state=open]]:opacity-100',
                                        isActive ? 'from-slate-100' : 'from-slate-50',
                                      )}
                                    >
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
                                            aria-label={`Actions for ${formatUrl(report.url)}`}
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
                                              <Check className="h-4 w-4 mr-2 text-emerald-700" />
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
              <CloudOnly>
                <div className="p-3 border-t border-slate-200 shrink-0 bg-gradient-to-t from-slate-50 to-white">
                  {/* `~` escapes the /dashboard nest base (see the profile link
                    below) so this reaches the top-level /auth route rather than
                    /dashboard/auth, which has no matching nested route. */}
                  <Link href="~/auth">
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
              </CloudOnly>
            )}

            {isAuthenticated && user && (
              <div className="p-3 border-t border-slate-200 shrink-0 bg-gradient-to-t from-slate-50 to-white">
                {/* `~` escapes the /dashboard nest base so this always targets
                    the top-level /profile route (the standalone Profile page),
                    not /dashboard/profile which has no matching nested route. */}
                <Link href="~/profile">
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
      {/* The desktop sidebar opens these too. It used to render only the add
          modal, so a Free user's "Analyze your first site" did nothing, and a
          site added here did not open its analysis like the mobile one does. */}
      <AddDomainModal
        open={addDomainOpen}
        onClose={() => setAddDomainOpen(false)}
        onAdded={handleDomainAdded}
      />
      <DomainUpgradePrompt
        open={upgradePromptOpen}
        onOpenChange={setUpgradePromptOpen}
        plan={usage?.plan}
        trialEndsAt={user?.trialEndsAt}
      />
    </TooltipProvider>
  );
}
