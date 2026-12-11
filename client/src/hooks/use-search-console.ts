/**
 * TanStack Query hooks for the Search Console routes (server/routes/searchConsole.ts).
 *
 * Every route answers 404 when Search Console is not configured on the
 * server: `isNotConfigured` tells the UI to say so. The daily series and the
 * fix before/after answer 403 PLAN_REQUIRED for free plans: `isPlanRequired`.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, apiRequest } from '@/lib/queryClient';
import type {
  ConnectionView,
  FixImpact,
  SearchConsoleDaily,
  SearchConsoleSummary,
  SeriesRange,
} from '@shared/searchConsoleTypes';

const STALE_MS = 5 * 60 * 1000;

async function getData<T>(url: string): Promise<T> {
  const res = await apiRequest(url, 'GET');
  const body = (await res.json()) as { data: T };
  return body.data;
}

export function isNotConfigured(err: unknown): boolean {
  return err instanceof ApiError && err.status === 404;
}

export function isPlanRequired(err: unknown): boolean {
  if (!(err instanceof ApiError) || err.status !== 403) return false;
  const { error, code } = err.body;
  return code === 'PLAN_REQUIRED' || (typeof error === 'object' && error?.code === 'PLAN_REQUIRED');
}

export const searchConsoleKeys = {
  all: ['search-console'] as const,
  connections: ['search-console', 'connections'] as const,
  summary: (domainId: string) => ['search-console', domainId, 'summary'] as const,
  daily: (domainId: string, range: SeriesRange) =>
    ['search-console', domainId, 'daily', range] as const,
  fix: (domainId: string, findingId: string) =>
    ['search-console', domainId, 'fix', findingId] as const,
};

export function useSearchConsoleConnections() {
  return useQuery({
    queryKey: searchConsoleKeys.connections,
    queryFn: () => getData<ConnectionView[]>('/api/search-console/connections'),
    staleTime: STALE_MS,
  });
}

export function useSearchConsoleSummary(domainId: string, enabled: boolean) {
  return useQuery({
    queryKey: searchConsoleKeys.summary(domainId),
    queryFn: () => getData<SearchConsoleSummary>(`/api/domains/${domainId}/search-console/summary`),
    enabled,
    staleTime: STALE_MS,
  });
}

export function useSearchConsoleDaily(domainId: string, range: SeriesRange) {
  return useQuery({
    queryKey: searchConsoleKeys.daily(domainId, range),
    queryFn: () =>
      getData<SearchConsoleDaily>(`/api/domains/${domainId}/search-console/daily?range=${range}`),
    staleTime: STALE_MS,
    placeholderData: (prev) => prev,
  });
}

export function useFixImpact(domainId: string, findingId: string) {
  return useQuery({
    queryKey: searchConsoleKeys.fix(domainId, findingId),
    queryFn: () => getData<FixImpact>(`/api/domains/${domainId}/search-console/fixes/${findingId}`),
    staleTime: STALE_MS,
  });
}

export function useDisconnectSearchConsole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (connectionId: string) =>
      apiRequest(`/api/search-console/connections/${connectionId}`, 'DELETE'),
    // Every domain's summary depends on the connection, so drop them all.
    onSuccess: () => qc.invalidateQueries({ queryKey: searchConsoleKeys.all }),
  });
}
