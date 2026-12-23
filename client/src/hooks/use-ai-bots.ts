/**
 * TanStack Query hooks for the bot visits of a site and the Cloudflare connections
 * (server/routes/aiBots.ts and cloudflare.ts).
 *
 * A 404 with the code CLOUDFLARE_DISABLED means that the server has the feature off:
 * `isCloudflareDisabled` tells the UI to render nothing. All routes share one limit of 120
 * requests in 15 minutes for a user, so only a site polls that the server links or loads for the
 * first time, or whose missed days it loads after a connect.
 */
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AiBotView, CloudflareConnectionView } from '@shared/aiBotTypes';
import { ApiError, apiRequest } from '@/lib/queryClient';
import { CALLBACK_PARAMS, cloudflareToast } from '@/lib/ai-bots';
import { apiErrorCode, getData } from './use-ai-visibility';
import { useCallbackParams } from './use-callback-params';
import { useToast } from './use-toast';

const STALE_MS = 5 * 60 * 1000;
const POLL_MS = 10 * 1000;
const SLOW_POLL_MS = 60 * 1000;
/** The quick polls end then. A load that a restart of the server stopped goes on in the night. */
const QUICK_MS = 3 * 60 * 1000;
const QUICK_POLLS = QUICK_MS / POLL_MS;
/** A slow connect links the sites after the callback answered. */
const RELOAD_CONNECTIONS_MS = 20 * 1000;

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

/** The server changes the view by itself: it links the site or loads its first days. */
export function isMoving(view: AiBotView): boolean {
  return view.state === 'linking' || view.historyLoading;
}

/** `catchingUp`: a connect was a moment ago, so the server loads the days that it missed. */
export function useAiBots(domainId: string, enabled: boolean, catchingUp: boolean) {
  return useQuery({
    queryKey: aiBotKeys.view(domainId),
    queryFn: () => getData<AiBotView>(`/api/domains/${domainId}/ai-bots`),
    enabled,
    staleTime: STALE_MS,
    // React Query stops the interval while the tab is hidden.
    refetchInterval: ({ state: { status, data, dataUpdateCount } }) => {
      if (status !== 'success' || !data) return false;
      if (catchingUp && data.outdated) return POLL_MS;
      if (!isMoving(data)) return false;
      return dataUpdateCount <= QUICK_POLLS ? POLL_MS : SLOW_POLL_MS;
    },
  });
}

export function useCloudflareConnections() {
  return useQuery({
    queryKey: aiBotKeys.connections,
    queryFn: () => getData<CloudflareConnectionView[]>('/api/cloudflare/connections'),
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

/**
 * Shows the `?cf=` result once, then loads the connections and the views again. Returns true for
 * the first 3 minutes after a connect.
 */
export function useCloudflareCallback(): boolean {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [justConnected, setJustConnected] = useState(false);
  useEffect(() => {
    if (!justConnected) return;
    const timers = [
      // Only a page that shows the connections asks for them again.
      setTimeout(
        () => void qc.invalidateQueries({ queryKey: aiBotKeys.connections }),
        RELOAD_CONNECTIONS_MS,
      ),
      setTimeout(() => setJustConnected(false), QUICK_MS),
    ];
    return () => timers.forEach(clearTimeout);
  }, [justConnected, qc]);
  useCallbackParams((params) => {
    const result = cloudflareToast(params);
    if (!result) return false;
    toast(result);
    if (params.get('cf') === 'connected') setJustConnected(true);
    // A request that runs already started after the callback, so its answer is new.
    void qc.invalidateQueries({ queryKey: aiBotKeys.all }, { cancelRefetch: false });
    return true;
  }, CALLBACK_PARAMS);
  return justConnected;
}
