import { useEffect } from 'react';
import type { RescanIssue } from '@shared/rescan';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { domainsApi, siteAnalysesApi } from '../lib/api-domains';
import { ApiError } from '../lib/queryClient';
import { aiBotKeys } from './use-ai-bots';

export function useDomainsList(enabled = true) {
  return useQuery({
    queryKey: ['domains'],
    queryFn: () => domainsApi.list(),
    enabled,
  });
}

export function useDomain(id: string | undefined) {
  return useQuery({
    queryKey: ['domain', id],
    queryFn: () => domainsApi.get(id!),
    enabled: !!id,
  });
}

export function useCreateDomain() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: domainsApi.create,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['domains'] }),
  });
}

/** Delete (archive) a site: it leaves the sites list and frees its plan slot. */
export function useDeleteDomain(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => domainsApi.archive(id),
    onSuccess: () => {
      qc.removeQueries({ queryKey: ['domain', id] });
      qc.invalidateQueries({ queryKey: ['domains'] });
    },
  });
}

export function useUpdateDomainClientName(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (clientName: string) => domainsApi.updateClientName(id, clientName),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['domain', id] });
      qc.invalidateQueries({ queryKey: ['domains'] });
    },
  });
}

/** Start or stop the public link of the site report. */
export function useSetSiteSharing(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (on: boolean) => domainsApi.setSharing(id, on),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['domain', id] }),
  });
}

export function useVerifyDomain(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (method: 'dns' | 'meta' | 'file') => domainsApi.verify(id, method),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['domain', id] });
      qc.invalidateQueries({ queryKey: ['domains'] });
      // The bot visits of a site need a verified site.
      qc.invalidateQueries({ queryKey: aiBotKeys.view(id) });
    },
  });
}

export function useStartSiteAnalysis(domainId: string) {
  return useMutation({
    mutationFn: (seedUrls?: string[]) => domainsApi.startSiteAnalysis(domainId, seedUrls),
  });
}

export function useStartTargetedAnalysis(domainId: string) {
  const qc = useQueryClient();
  return useMutation({
    // The re-scan is the newest run of the site now, and its pages show it.
    // Not returned: the caller opens the progress of the re-scan without a wait.
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['domain', domainId] });
    },
    mutationFn: ({ urls, issue }: { urls: string[]; issue?: RescanIssue }) =>
      domainsApi.startTargetedAnalysis(domainId, urls, issue),
  });
}

const RESCAN_POLL_MS = 2500;
const POLL_MS = 2000;
const POLL_AFTER_ERROR_MS = 5000;

const isGone = (error: Error | null) => error instanceof ApiError && error.status === 404;

/** The re-scan page's data, polled until the re-scan finishes or is gone. */
export function useRescan(id: string | undefined) {
  const qc = useQueryClient();
  return useQuery({
    queryKey: ['rescan', id],
    queryFn: async () => {
      const view = await siteAnalysesApi.getRescan(id!);
      // The site report changed: refresh what the site page shows.
      if (view.status === 'complete') {
        qc.invalidateQueries({ queryKey: ['domain', view.domainId] });
      }
      return view;
    },
    enabled: !!id,
    refetchInterval: ({ state: { data, error } }) => {
      const status = data?.status;
      if (status === 'complete' || status === 'failed' || status === 'paused') return false;
      if (!error) return RESCAN_POLL_MS;
      // The page has no "Try again", so it asks again also when the first request fails.
      return isGone(error) ? false : POLL_AFTER_ERROR_MS;
    },
  });
}

export function useSiteAnalysisDelta(id: string | undefined, watermark?: string | null) {
  return useQuery({
    queryKey: ['site-analysis-delta', id, watermark ?? ''],
    queryFn: () => siteAnalysesApi.getDelta(id!),
    enabled: !!id,
  });
}

export function useIssuesTrend(domainId: string | undefined, watermark?: string | null) {
  return useQuery({
    queryKey: ['issues-trend', domainId, watermark ?? ''],
    queryFn: () => domainsApi.getIssuesTrend(domainId!),
    enabled: !!domainId,
  });
}

export function useDomainScoreHistory(domainId: string | undefined, watermark?: string | null) {
  return useQuery({
    queryKey: ['domain-score-history', domainId, watermark ?? ''],
    queryFn: () => domainsApi.getScoreHistory(domainId!),
    enabled: !!domainId,
  });
}

interface SiteAnalysisOptions {
  /**
   * Ask again also when the first request fails. For a caller that knows that the
   * scan runs, or that has no "Try again" button.
   */
  keepTrying?: boolean;
}

/**
 * A run is polled until it ends. A failed request makes the polling slower, so a
 * running scan recovers by itself. Without an answer to go on, it ends the polling.
 */
export function useSiteAnalysis(
  id: string | undefined,
  { keepTrying = false }: SiteAnalysisOptions = {},
) {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ['site-analysis', id],
    queryFn: () => siteAnalysesApi.get(id!),
    enabled: !!id,
    refetchInterval: ({ state: { data, error } }) => {
      const status = data?.siteAnalysis?.status;
      if (status === 'complete' || status === 'failed') return false;
      if (!error) return POLL_MS;
      return isGone(error) || (!data && !keepTrying) ? false : POLL_AFTER_ERROR_MS;
    },
  });
  // The domains list carries each domain's latest site score (sidebar), and
  // the cache never goes stale on its own, so refresh it once a run finishes.
  const status = query.data?.siteAnalysis?.status;
  useEffect(() => {
    if (status === 'complete') qc.invalidateQueries({ queryKey: ['domains'] });
  }, [status, qc]);
  return query;
}

export function usePauseSiteAnalysis(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => siteAnalysesApi.pause(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['site-analysis', id] }),
  });
}

export function useResumeSiteAnalysis(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => siteAnalysesApi.resume(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['site-analysis', id] }),
  });
}

export function useCurateSiteAnalysis(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (selectedUrls: string[]) => siteAnalysesApi.curate(id, selectedUrls),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['site-analysis', id] }),
  });
}

export function useCurateSections(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      sections,
      extraUrls,
    }: {
      sections: Array<{ signature: string; sampleSize: number }>;
      extraUrls: string[];
    }) => siteAnalysesApi.curateSections(id, sections, extraUrls),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['site-analysis', id] }),
  });
}

export function useSiteAnalysisIssues(id: string | undefined, watermark?: string | null) {
  return useQuery({
    queryKey: ['site-analysis-issues', id, watermark ?? ''],
    queryFn: () => siteAnalysesApi.getIssues(id!),
    enabled: !!id,
  });
}

/**
 * The fix plan for a site analysis.
 *
 * Intentionally has no call sites since top-actions.tsx was removed: that UI
 * duplicated the Issues list, but GET /api/site-analyses/:id/fix-plan is the
 * severity-tagged action list agents consume, and this hook is the client half
 * of the agent-access follow-up. Do not delete it as dead code - nothing in the
 * repo flags it either way, since eslint's no-unused-vars does not cover unused
 * exports and there is no knip/ts-prune here.
 */
export function useFixPlan(id: string | undefined, watermark?: string | null) {
  return useQuery({
    queryKey: ['fix-plan', id, watermark ?? null],
    queryFn: () => siteAnalysesApi.fixPlan(id!),
    enabled: !!id,
    staleTime: 5 * 60 * 1000,
  });
}
