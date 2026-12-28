/**
 * What the pages of one site need: the site, its newest scan and the report to
 * show. Used by the app (site-page.tsx) and by the public page of a report.
 */
import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  useDomain,
  useSiteAnalysis,
  useSiteAnalysisIssues,
  useStartSiteAnalysis,
} from '@/hooks/use-domains';
import { useToast } from '@/hooks/use-toast';
import type { Domain, SiteAnalysisPageRow, SiteAnalysisSummary } from '@/lib/api-domains';
import { ApiError } from '@/lib/queryClient';
import { describeSiteRunError } from '@/lib/site-run-errors';

export interface ReadySite {
  state: 'ready';
  domain: Domain;
  /** False for a person who only reads a shared report. */
  isOwner: boolean;
  latest: SiteAnalysisSummary | null;
  /** The newest run, or after a failed one the last complete run. */
  report: SiteAnalysisSummary | null;
  /** The pages of the report. Only with the option `pages`. */
  pages?: SiteAnalysisPageRow[];
  running: boolean;
  failed: boolean;
  /** Over the site limit of the plan: the site runs no paid work. */
  paused: boolean;
  runRefusal: { error: string; nextAvailable: string | null } | null;
  /** The newest run failed, and the server allows another one now. */
  canRetry: boolean;
  startScan: () => void;
  starting: boolean;
}

export type SiteView = { state: 'loading' | 'not-found' | 'signed-out' } | ReadySite;

const isDone = (status: string | undefined) => status === 'complete' || status === 'failed';

/**
 * The newest run and the report. The run is polled only while it runs, because
 * `pages` brings the rows of every page of the site.
 */
function useSiteRun(id: string, pages: boolean) {
  const queryClient = useQueryClient();
  const { data, isLoading, isError, error } = useDomain(id);

  const cachedLatest = data?.latestSiteAnalysis ?? null;
  const wanted = pages || !isDone(cachedLatest?.status);
  const { data: latestDetail } = useSiteAnalysis(wanted ? cachedLatest?.id : undefined);
  // Prefer the live-polled detail over the cached copy, so that each change of
  // the status shows at once.
  const latest = latestDetail?.siteAnalysis ?? cachedLatest;
  const failed = latest?.status === 'failed';

  // The server adds the last report and the limit only to a failed run, so ask
  // again when the run fails while the page is open.
  const failureLoaded = cachedLatest?.status === 'failed';
  useEffect(() => {
    if (failed && !failureLoaded) queryClient.invalidateQueries({ queryKey: ['domain', id] });
  }, [failed, failureLoaded, queryClient, id]);

  const lastComplete = failed ? (data?.lastCompleteSiteAnalysis ?? null) : null;
  const { data: lastCompleteDetail } = useSiteAnalysis(pages ? lastComplete?.id : undefined);
  return {
    data,
    isLoading,
    error: isError ? error : null,
    latest,
    report: latest?.status === 'complete' ? latest : lastComplete,
    pages: (lastComplete ? lastCompleteDetail : latestDetail)?.pages,
    failed,
    failureLoaded,
  };
}

export function useSite(id: string, { pages = false }: { pages?: boolean } = {}): SiteView {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { data, isLoading, error, latest, failed, failureLoaded, ...run } = useSiteRun(id, pages);
  const { mutate: startRun, isPending: starting } = useStartSiteAnalysis(id);

  function startScan() {
    startRun(undefined, {
      // The new run takes over in the head and on Overview. No navigation.
      onSuccess: () => queryClient.invalidateQueries({ queryKey: ['domain', id] }),
      onError: (err) =>
        toast({ title: 'Site scan not started', description: describeSiteRunError(err) }),
    });
  }

  // A deleted site, or someone else's, answers 404. A refetch that fails for a
  // moment keeps the page, and an open dialog with it.
  const signedOut = error instanceof ApiError && error.status === 401;
  const gone = error instanceof ApiError && error.status === 404;
  if (error && (!data || signedOut || gone))
    return { state: signedOut ? 'signed-out' : 'not-found' };
  if (isLoading || !data) return { state: 'loading' };

  const isOwner = data.isOwner !== false;
  const runRefusal = failed ? (data.nextRunRefusal ?? null) : null;
  return {
    state: 'ready',
    domain: data.domain,
    isOwner,
    latest,
    report: run.report,
    pages: run.pages,
    running: !!latest && !isDone(latest.status),
    failed,
    paused: isOwner && !!data.domain.pausedAt,
    runRefusal,
    canRetry: failed && failureLoaded && !runRefusal,
    startScan,
    starting,
  };
}

/** The open issues of a report. One cache entry for the list, the summary and the help. */
export function useReportIssues(report: SiteAnalysisSummary | null) {
  const { data, isLoading } = useSiteAnalysisIssues(
    report?.id,
    report?.completedAt ?? report?.id ?? null,
  );
  return { issues: data?.issues, isLoading };
}
