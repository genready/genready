import { useQuery } from '@tanstack/react-query';
import { useLocation } from 'wouter';
import { useAuth } from '@/hooks/use-auth';
import { useDomainsList } from '@/hooks/use-domains';
import { useHiddenSiteParts } from '@/hooks/use-hidden-site-parts';
import { useLastKnown } from '@/hooks/use-last-known';
import { appBreadcrumb, appNav, type AppNav, type BreadcrumbItem } from '@/lib/app-nav';
import { reportIdIn, siteIdIn, type SitePart } from '@/lib/app-paths';
import type { Domain } from '@/lib/api-domains';
import { fetchReportStatus, getAnalysisReport } from '@/lib/api';
import { apiRequest } from '@/lib/queryClient';
import { isReportFinished } from '@/lib/report-prefetch';

type CachedReport = { url: string; domainId: string | null };

export interface AppMenu {
  location: string;
  nav: AppNav;
  /** Undefined until the list of sites is loaded. */
  sites: readonly Domain[] | undefined;
  sitesFailed: boolean;
  /** The open site. Undefined on the lists, and for a site that is not in the list. */
  site: Domain | undefined;
  hiddenParts: ReadonlySet<SitePart>;
  breadcrumb: BreadcrumbItem[];
}

function useScanCount(): number | undefined {
  return useQuery({
    queryKey: ['/api/my-reports', 'count'],
    queryFn: async () => {
      const res = await apiRequest('/api/my-reports?limit=1', 'GET');
      return ((await res.json()) as { total: number }).total;
    },
  }).data;
}

/**
 * The report page loads the status and then the report. This reads the same
 * cache entries and never sends a request. The functions are those of the report
 * page, because an entry keeps the function of the part that made it first. `loading`: a finished report is on
 * its way, or its status is. A running scan and a failed load are not loading.
 */
function useCachedReport(id: string | undefined): { report?: CachedReport; loading: boolean } {
  const status = useQuery({
    queryKey: ['/api/report/status', id],
    queryFn: () => fetchReportStatus(id!),
    enabled: false,
  });
  const report = useQuery({
    queryKey: ['/api/report', id],
    queryFn: () => getAnalysisReport(id!),
    enabled: false,
  });
  const onItsWay = status.data ? isReportFinished(status.data) : !status.error;
  return { report: report.data, loading: !report.data && !report.error && onItsWay };
}

/** What the sidebar, the phone bar and the breadcrumb show for the open page. */
export function useAppMenu(): AppMenu {
  const [location] = useLocation();
  const { account, hasCmsAccess, isAdmin } = useAuth();
  const { data: siteList, isError: sitesFailed } = useDomainsList();
  const sites = siteList?.domains;
  const scanCount = useScanCount();
  const reportId = reportIdIn(location);
  const { report, loading } = useCachedReport(reportId);

  // Null: the page belongs to no known site. Undefined: the report or the list still loads.
  let pageSite: string | null | undefined;
  if (!reportId) pageSite = siteIdIn(location) ?? null;
  else if (loading || (report && !sites && !sitesFailed)) pageSite = undefined;
  else pageSite = sites?.find((s) => s.id === report?.domainId)?.id ?? null;
  const siteId = useLastKnown(pageSite) ?? undefined;

  const hiddenParts = useHiddenSiteParts(siteId);
  const site = sites?.find((s) => s.id === siteId);
  const nav = appNav({
    location,
    account,
    hasCmsAccess,
    isAdmin,
    siteCount: sites?.length,
    scanCount,
    siteId,
    hiddenParts,
  });
  const breadcrumb = appBreadcrumb({
    location,
    siteId,
    siteName: site?.hostname,
    reportUrl: report?.url,
    hiddenParts,
  });
  return { location, nav, sites, sitesFailed, site, hiddenParts, breadcrumb };
}
