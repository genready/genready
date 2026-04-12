import { useRef, useMemo, useCallback, useEffect } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Link, useParams } from 'wouter';
import { apiRequest } from '@/lib/queryClient';

interface ReportEntry {
  id: string;
  url: string;
  status: string;
  finalScores: { overall?: number } | null;
  createdAt: string;
}

interface ReportsPage {
  reports: ReportEntry[];
  total: number;
}

type DateGroup = 'today' | 'yesterday' | 'thisWeek' | 'thisMonth' | 'older';

const GROUP_LABELS: Record<DateGroup, string> = {
  today: 'Today',
  yesterday: 'Yesterday',
  thisWeek: 'This week',
  thisMonth: 'This month',
  older: 'Older',
};

function getDateGroup(dateStr: string): DateGroup {
  const date = new Date(dateStr);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const weekAgo = new Date(today);
  weekAgo.setDate(weekAgo.getDate() - 7);
  const monthAgo = new Date(today);
  monthAgo.setMonth(monthAgo.getMonth() - 1);

  if (date >= today) return 'today';
  if (date >= yesterday) return 'yesterday';
  if (date >= weekAgo) return 'thisWeek';
  if (date >= monthAgo) return 'thisMonth';
  return 'older';
}

function getDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

function getPathname(url: string): string {
  try {
    const p = new URL(url).pathname;
    return p === '/' ? '/' : p;
  } catch {
    return url;
  }
}

export function SidebarScanHistory() {
  const { jobId: activeId } = useParams<{ jobId?: string }>();
  const loadMoreRef = useRef<HTMLDivElement>(null);

  const { data, fetchNextPage, hasNextPage, isFetchingNextPage } = useInfiniteQuery<ReportsPage>({
    queryKey: ['/api/my-reports'],
    queryFn: async ({ pageParam = 0 }) => {
      const res = await apiRequest(`/api/my-reports?limit=20&offset=${pageParam}`, 'GET');
      return res.json();
    },
    initialPageParam: 0,
    getNextPageParam: (lastPage, allPages) => {
      const totalFetched = allPages.reduce((sum, p) => sum + p.reports.length, 0);
      return totalFetched < lastPage.total ? totalFetched : undefined;
    },
  });

  const allReports = useMemo(
    () => data?.pages.flatMap((p) => p.reports) ?? [],
    [data]
  );

  const grouped = useMemo(() => {
    const groups = new Map<DateGroup, ReportEntry[]>();
    for (const r of allReports) {
      const g = getDateGroup(r.createdAt);
      const list = groups.get(g) ?? [];
      list.push(r);
      groups.set(g, list);
    }
    const order: DateGroup[] = ['today', 'yesterday', 'thisWeek', 'thisMonth', 'older'];
    return order.filter((g) => groups.has(g)).map((g) => ({ group: g, reports: groups.get(g)! }));
  }, [allReports]);

  const observerCallback = useCallback(
    (entries: IntersectionObserverEntry[]) => {
      if (entries[0]?.isIntersecting && hasNextPage && !isFetchingNextPage) {
        fetchNextPage();
      }
    },
    [fetchNextPage, hasNextPage, isFetchingNextPage]
  );

  useEffect(() => {
    const el = loadMoreRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(observerCallback, { threshold: 0.1 });
    observer.observe(el);
    return () => observer.disconnect();
  }, [observerCallback]);

  if (allReports.length === 0) {
    return (
      <div className="px-3 py-4 text-sm text-gray-400 text-center">
        No scans yet
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto">
      {grouped.map(({ group, reports }) => (
        <div key={group}>
          <div className="px-3 pt-3 pb-1 text-xs font-medium text-gray-400 uppercase tracking-wider">
            {GROUP_LABELS[group]}
          </div>
          {reports.map((r) => {
            const isActive = r.id === activeId;
            const score = r.finalScores?.overall;
            return (
              <Link
                key={r.id}
                href={`/dashboard/report/${r.id}`}
                className={`block px-3 py-2 text-sm hover:bg-gray-100 transition-colors ${
                  isActive ? 'bg-blue-50 border-l-2 border-blue-600' : ''
                }`}
              >
                <div className="flex items-center gap-2">
                  <div className="flex-1 min-w-0">
                    <div className="truncate font-medium text-gray-800">{getDomain(r.url)}</div>
                    <div className="truncate text-xs text-gray-500">{getPathname(r.url)}</div>
                  </div>
                  {r.status === 'complete' && score != null ? (
                    <div className={`text-xs font-semibold px-1.5 py-0.5 rounded ${
                      score >= 70 ? 'bg-green-100 text-green-700' :
                      score >= 40 ? 'bg-amber-100 text-amber-700' :
                      'bg-red-100 text-red-700'
                    }`}>
                      {Math.round(score)}
                    </div>
                  ) : r.status === 'failed' ? (
                    <div className="text-xs text-red-400">failed</div>
                  ) : (
                    <div className="text-xs text-gray-400">...</div>
                  )}
                </div>
              </Link>
            );
          })}
        </div>
      ))}
      <div ref={loadMoreRef} className="h-4" />
      {isFetchingNextPage && (
        <div className="text-xs text-gray-400 text-center py-2">Loading...</div>
      )}
    </div>
  );
}
