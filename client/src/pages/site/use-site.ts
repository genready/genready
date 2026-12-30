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
import type {
  Domain,
  SiteAnalysisPageRow,
  SiteAnalysisSummary,
  SiteSharing,
} from '@/lib/api-domains';
import { ApiError } from '@/lib/queryClient';
import { describeSiteRunError } from '@/lib/site-run-errors';

export interface ReadySite {
  state: 'ready';
  domain: Domain;
  /** False for a person who only reads a shared report. */
  isOwner: boolean;
  /** The public link of the report. Off for a reader, who does not manage it. */
  sharing: SiteSharing;
  latest: SiteAnalysisSummary | null;
  /** The newest run, or the last complete one until the newest is complete. */
  report: SiteAnalysisSummary | null;
  /** The pages of the report. Only with the option `pages`. */
  pages?: SiteAnalysisPageRow[];
  /** The pages did not load, and there are none from before. */
  pagesFailed: boolean;
  reloadPages: () => void;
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

export type SiteView =
  | { state: 'loading' | 'not-found' | 'signed-out' }
  /** The server or the connection failed. That says nothing about the site. */
  | { state: 'error'; retry: () => void }
  | ReadySite;

const NOT_SHARED: SiteSharing = { on: false, canStop: false };

const isDone = (status: string | undefined) => status === 'complete' || status === 'failed';

/**
 * The newest run and the report. The run is polled only while it runs, because
 * `pages` brings the rows of every page of the site.
 */
function useSiteRun(id: string, pages: boolean) {
  const queryClient = useQueryClient();
  const { data, isLoading, isError, error, refetch } = useDomain(id);

  const cachedLatest = data?.latestSiteAnalysis ?? null;
  const cachedRuns = !isDone(cachedLatest?.status);
  const latestQuery = useSiteAnalysis(pages || cachedRuns ? cachedLatest?.id : undefined, {
    keepTrying: cachedRuns,
  });
  // Prefer the live-polled detail over the cached copy, so that each change of
  // the status shows at once.
  const latest = latestQuery.data?.siteAnalysis ?? cachedLatest;
  const failed = latest?.status === 'failed';

  // The server adds the limit only to a failed run, so ask again when the run
  // fails while the page is open.
  const failureLoaded = cachedLatest?.status === 'failed';
  useEffect(() => {
    if (failed && !failureLoaded) queryClient.invalidateQueries({ queryKey: ['domain', id] });
  }, [failed, failureLoaded, queryClient, id]);

  const complete = latest?.status === 'complete';
  const lastComplete = complete ? null : (data?.lastCompleteSiteAnalysis ?? null);
  const lastCompleteQuery = useSiteAnalysis(pages ? lastComplete?.id : undefined);
  const reportQuery = lastComplete ? lastCompleteQuery : latestQuery;
  return {
    data,
    isLoading,
    error: isError ? error : null,
    retry: () => void refetch(),
    latest,
    report: complete ? latest : lastComplete,
    pages: reportQuery.data?.pages,
    pagesFailed: reportQuery.isError && !reportQuery.data,
    reloadPages: () => void reportQuery.refetch(),
    failed,
    failureLoaded,
  };
}

export function useSite(id: string, { pages = false }: { pages?: boolean } = {}): SiteView {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { data, isLoading, error, retry, latest, failed, failureLoaded, ...run } = useSiteRun(
    id,
    pages,
  );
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
  const status = error instanceof ApiError ? error.status : null;
  if (status === 401) return { state: 'signed-out' };
  if (status === 404) return { state: 'not-found' };
  if (error && !data) return { state: 'error', retry };
  if (isLoading || !data) return { state: 'loading' };

  const isOwner = data.isOwner !== false;
  const runRefusal = failed ? (data.nextRunRefusal ?? null) : null;
  return {
    state: 'ready',
    domain: data.domain,
    isOwner,
    sharing: data.sharing ?? NOT_SHARED,
    latest,
    report: run.report,
    pages: run.pages,
    pagesFailed: run.pagesFailed,
    reloadPages: run.reloadPages,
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
  const { data, isError, refetch } = useSiteAnalysisIssues(
    report?.id,
    report?.completedAt ?? report?.id ?? null,
  );
  return { issues: data?.issues, failed: isError, reload: () => void refetch() };
}
