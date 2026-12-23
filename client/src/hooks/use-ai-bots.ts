/**
 * TanStack Query hooks for the bot visits of a site and the Cloudflare connections
 * (server/routes/aiBots.ts and cloudflare.ts).
 *
 * A 404 with the code CLOUDFLARE_DISABLED means that the server has the feature off:
 * `isCloudflareDisabled` tells the UI to render nothing. All routes share one limit of 120
 * requests in 15 minutes for a user, so only the first load of a site polls.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AiBotView, CloudflareConnectionView } from '@shared/aiBotTypes';
import { ApiError, apiRequest } from '@/lib/queryClient';
import { CALLBACK_PARAMS, cloudflareToast } from '@/lib/ai-bots';
import { apiErrorCode, getData } from './use-ai-visibility';
import { useCallbackParams } from './use-callback-params';
import { useToast } from './use-toast';

const STALE_MS = 5 * 60 * 1000;
const FIRST_LOAD_POLL_MS = 10 * 1000;

export const aiBotKeys = {
  all: ['ai-bots'] as const,
  connections: ['ai-bots', 'connections'] as const,
  view: (domainId: string) => ['ai-bots', 'view', domainId] as const,
};

export function isCloudflareDisabled(err: unknown): boolean {
  return (
    err instanceof ApiError && err.status === 404 && apiErrorCode(err) === 'CLOUDFLARE_DISABLED'
  );
}

export function useAiBots(domainId: string, enabled: boolean) {
  return useQuery({
    queryKey: aiBotKeys.view(domainId),
    queryFn: () => getData<AiBotView>(`/api/domains/${domainId}/ai-bots`),
    enabled,
    staleTime: STALE_MS,
    // React Query stops the interval while the tab is hidden.
    refetchInterval: ({ state: { status, data } }) =>
      status === 'success' && data?.state === 'loading' ? FIRST_LOAD_POLL_MS : false,
  });
}

export function useCloudflareConnections(enabled = true) {
  return useQuery({
    queryKey: aiBotKeys.connections,
    queryFn: () => getData<CloudflareConnectionView[]>('/api/cloudflare/connections'),
    enabled,
    staleTime: STALE_MS,
  });
}

/** "I block this on purpose" (`on`), or its "Undo". */
export function useSetIntentionalBlock(domainId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ bot, on }: { bot: string; on: boolean }) =>
      apiRequest(
        `/api/domains/${domainId}/ai-bots/blocks/${encodeURIComponent(bot)}`,
        on ? 'PUT' : 'DELETE',
      ),
    // Returned, so the mutation ends only when the section shows the new state.
    onSuccess: () => qc.invalidateQueries({ queryKey: aiBotKeys.view(domainId) }),
  });
}

export function useDisconnectCloudflare() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (connectionId: string) =>
      apiRequest(`/api/cloudflare/connections/${connectionId}`, 'DELETE'),
    // The server deletes the visits of every site of this connection.
    onSuccess: () => qc.invalidateQueries({ queryKey: aiBotKeys.all }),
  });
}

/** Shows the `?cf=` result once, then loads the connections and the views again. */
export function useCloudflareCallback(): void {
  const { toast } = useToast();
  const qc = useQueryClient();
  useCallbackParams((params) => {
    const result = cloudflareToast(params);
    if (!result) return false;
    toast(result);
    // A request that runs already started after the callback, so its answer is new.
    void qc.invalidateQueries({ queryKey: aiBotKeys.all }, { cancelRefetch: false });
    return true;
  }, CALLBACK_PARAMS);
}
