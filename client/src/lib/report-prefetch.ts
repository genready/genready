import type { QueryClient } from '@tanstack/react-query';
import { fetchReportStatus, getAnalysisReport } from './api';

/**
 * Start a report page's data before its code has even loaded.
 *
 * The report page used to be a waterfall: main bundle, then the report chunk,
 * then (once mounted) the status request, then (once the status came back
 * complete) the full report. entry-client.tsx now calls this at startup, so
 * both requests run alongside the chunk download and the page mounts onto a
 * warm cache.
 *
 * The query keys and fetchers are the ones pages/report uses, so its
 * useQuery calls join these requests instead of repeating them.
 */

const REPORT_PATH = /^\/(?:dashboard\/)?report\/([^/?#]+)\/?$/i;
/** `cancelled`: stopped with POST /api/v1/reports/:id/cancel. */
const TERMINAL = new Set(['complete', 'failed', 'cancelled']);

/** The scan has ended, so the full report can be loaded. */
export function isReportFinished(status: { status?: string } | null | undefined): boolean {
  return TERMINAL.has(String(status?.status));
}

/** The status query's refetchInterval: every 3 s until the scan ends. */
export function reportStatusPollInterval(status: { status?: string } | null | undefined) {
  return isReportFinished(status) ? false : 3000;
}

export function reportIdFromPath(pathname: string): string | null {
  return REPORT_PATH.exec(pathname)?.[1] ?? null;
}

interface Fetchers {
  fetchStatus: (jobId: string) => Promise<{ status?: string } | null>;
  fetchReport: (jobId: string) => Promise<unknown>;
}

const defaultFetchers: Fetchers = {
  fetchStatus: fetchReportStatus,
  fetchReport: getAnalysisReport,
};

export async function prefetchReport(
  queryClient: QueryClient,
  jobId: string,
  { fetchStatus, fetchReport }: Fetchers = defaultFetchers,
): Promise<void> {
  const statusKey = ['/api/report/status', jobId];
  const reportKey = ['/api/report', jobId];

  const [status] = await Promise.all([
    queryClient
      .fetchQuery({ queryKey: statusKey, queryFn: () => fetchStatus(jobId) })
      .catch(() => null),
    queryClient.prefetchQuery({ queryKey: reportKey, queryFn: () => fetchReport(jobId) }),
  ]);

  // Cached data never goes stale in this app (staleTime: Infinity). A report
  // fetched while the scan was still running is partial, and left in the
  // cache it would be shown as the final one, so only a terminal status keeps
  // it. The page fetches the full report itself once the status turns
  // terminal.
  if (!isReportFinished(status)) {
    queryClient.removeQueries({ queryKey: reportKey, exact: true });
  }
}
