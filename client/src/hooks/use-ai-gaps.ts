/**
 * TanStack Query hooks for the gap list and the briefs (server/routes/aiGaps.ts).
 * The keys sit under the AI visibility key root. A brief mutation puts the new
 * brief in the cache and loads the list again, because the list shows the status.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, apiRequest } from '@/lib/queryClient';
import type { BriefView, GapList } from '@shared/aiGapTypes';
import { aiVisibilityKeys, getData, readData } from './use-ai-visibility';

const STALE_MS = 5 * 60 * 1000;

const base = (domainId: string) => `/api/domains/${domainId}/ai-visibility`;

/** The message of the server (it is user copy), or the fallback for an error without one. */
export function apiMessage(err: unknown, fallback: string): string {
  return err instanceof ApiError && err.message ? err.message : fallback;
}

export type BriefUpdate =
  { briefId: string; action: 'done'; resultUrl?: string } | { briefId: string; action: 'dismiss' };

export function useGapList(domainId: string) {
  return useQuery({
    queryKey: aiVisibilityKeys.gaps(domainId),
    queryFn: () => getData<GapList>(`${base(domainId)}/gaps`),
    staleTime: STALE_MS,
  });
}

/** A null id loads nothing. */
export function useBrief(domainId: string, briefId: string | null) {
  return useQuery({
    queryKey: aiVisibilityKeys.brief(domainId, briefId),
    queryFn: () => getData<BriefView>(`${base(domainId)}/briefs/${briefId}`),
    enabled: briefId !== null,
    staleTime: STALE_MS,
  });
}

/** The server can take 2 minutes and allows 1 brief at a time, so there is no retry. */
export function useCreateBrief(domainId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (placeKey: string) =>
      readData<BriefView>(await apiRequest(`${base(domainId)}/briefs`, 'POST', { placeKey })),
    retry: false,
    // Returned, so the write ends only when the list shows the brief.
    onSuccess: (view) => {
      qc.setQueryData(aiVisibilityKeys.brief(domainId, view.id), view);
      return qc.invalidateQueries({ queryKey: aiVisibilityKeys.gaps(domainId) });
    },
    // A refused write (limit, open brief, not a gap) means that the list on screen is old.
    onError: () => qc.invalidateQueries({ queryKey: aiVisibilityKeys.gaps(domainId) }),
  });
}

export function useUpdateBrief(domainId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ briefId, ...body }: BriefUpdate) =>
      readData<BriefView>(await apiRequest(`${base(domainId)}/briefs/${briefId}`, 'PATCH', body)),
    retry: false,
    onSuccess: (view) => {
      qc.setQueryData(aiVisibilityKeys.brief(domainId, view.id), view);
      return qc.invalidateQueries({ queryKey: aiVisibilityKeys.gaps(domainId) });
    },
  });
}
