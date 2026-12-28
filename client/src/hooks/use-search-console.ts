/**
 * TanStack Query hooks for the Search Console routes (server/routes/searchConsole.ts).
 *
 * Every route answers 404 when Search Console is not configured on the
 * server: `isNotConfigured` tells the UI to say so. A 404 with the code
 * SEARCH_CONSOLE_DISABLED means the server switched the feature off:
 * `isDisabled` tells the UI to render nothing. The daily series and the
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
import { selfHost } from '@/lib/self-host';

const STALE_MS = 5 * 60 * 1000;

async function getData<T>(url: string): Promise<T> {
  const res = await apiRequest(url, 'GET');
  const body = (await res.json()) as { data: T };
  return body.data;
}

function errorCode(err: ApiError): string | undefined {
  const { error, code } = err.body;
  return code ?? (typeof error === 'object' ? error?.code : undefined);
}

/**
 * The server has Search Console configured but switched off (SEARCH_CONSOLE_ENABLED).
 * In a self-hosted copy the switch is one more missing setting, so it is "not configured".
 */
export function isDisabled(err: unknown): boolean {
  return (
    !selfHost() &&
    err instanceof ApiError &&
    err.status === 404 &&
    errorCode(err) === 'SEARCH_CONSOLE_DISABLED'
  );
}

export function isNotConfigured(err: unknown): boolean {
  return err instanceof ApiError && err.status === 404 && !isDisabled(err);
}

export function isPlanRequired(err: unknown): boolean {
  return err instanceof ApiError && err.status === 403 && errorCode(err) === 'PLAN_REQUIRED';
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

export const searchConsoleConnectionsQuery = {
  queryKey: searchConsoleKeys.connections,
  queryFn: () => getData<ConnectionView[]>('/api/search-console/connections'),
  staleTime: STALE_MS,
};

export function useSearchConsoleConnections() {
  return useQuery(searchConsoleConnectionsQuery);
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
    // Every domain's summary depends on the connection, so drop them all. A
    // site verified only through this account is unverified now: reload the
    // domains list too.
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: searchConsoleKeys.all }),
        qc.invalidateQueries({ queryKey: ['domains'] }),
      ]),
  });
}
