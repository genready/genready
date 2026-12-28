/**
 * TanStack Query hooks for the bot visits of a site and the Cloudflare connections
 * (server/routes/aiBots.ts and cloudflare.ts).
 *
 * A 404 with the code CLOUDFLARE_DISABLED means that the server has the feature off:
 * `isCloudflareDisabled` tells the UI to render nothing. All routes share one limit of 120
 * requests in 15 minutes for a user, so only these poll: a site that the server links or loads
 * for the first time, a site whose missed days it can be loading, and the connections after a
 * slow connect.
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
/** For old numbers without a known cause: nobody knows if a load runs. */
const CATCH_UP_POLL_MS = 30 * 1000;
/** The quick polls end then. A load that a restart of the server stopped goes on in the night. */
const QUICK_MS = 3 * 60 * 1000;
const QUICK_POLLS = QUICK_MS / POLL_MS;
const CATCH_UP_POLLS = QUICK_MS / CATCH_UP_POLL_MS;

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

/**
 * Old numbers, and nothing stops the server from loading the missed days. It does so when the
 * account gets its plan back, but the page cannot know if that load runs.
 */
function canCatchUp({ outdated, accessLost, paused, syncError }: AiBotView): boolean {
  return outdated && !accessLost && !paused && !syncError;
}

export const aiBotsQuery = (domainId: string) => ({
  queryKey: aiBotKeys.view(domainId),
  queryFn: () => getData<AiBotView>(`/api/domains/${domainId}/ai-bots`),
  staleTime: STALE_MS,
});

export const cloudflareConnectionsQuery = {
  queryKey: aiBotKeys.connections,
  queryFn: () => getData<CloudflareConnectionView[]>('/api/cloudflare/connections'),
  staleTime: STALE_MS,
};

/** `catchingUp`: a connect was a moment ago, so the server loads the days that it missed. */
export function useAiBots(domainId: string, enabled: boolean, catchingUp: boolean) {
  return useQuery({
    ...aiBotsQuery(domainId),
    enabled,
    // React Query stops the interval while the tab is hidden.
    refetchInterval: ({ state: { status, data, dataUpdateCount } }) => {
      if (status !== 'success' || !data) return false;
      if (catchingUp && data.outdated && !data.paused) return POLL_MS;
      if (isMoving(data)) return dataUpdateCount <= QUICK_POLLS ? POLL_MS : SLOW_POLL_MS;
      return canCatchUp(data) && dataUpdateCount <= CATCH_UP_POLLS ? CATCH_UP_POLL_MS : false;
    },
  });
}

/** A new connection has no site before the server links it. Another one can have sites already. */
function allHaveSites(connections: CloudflareConnectionView[]): boolean {
  return connections
    .filter((c) => c.status === 'active')
    .every((c) => c.zones.some((z) => z.domainIds.length > 0));
}

/** `linking`: a connect was a moment ago, and the server still links its sites. */
export function useCloudflareConnections(linking = false) {
  return useQuery({
    ...cloudflareConnectionsQuery,
    refetchInterval: ({ state: { data } }) =>
      linking && !(data && allHaveSites(data)) ? POLL_MS : false,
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

/** What is true in the first 3 minutes after a connect. */
interface AfterConnect {
  connected: boolean;
  /** The callback answered before the server linked the sites. */
  linking: boolean;
}
const NO_CONNECT: AfterConnect = { connected: false, linking: false };

/** Shows the `?cf=` result once, then loads the connections and the views again. */
export function useCloudflareCallback(): AfterConnect {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [after, setAfter] = useState(NO_CONNECT);
  useEffect(() => {
    if (!after.connected) return;
    const timer = setTimeout(() => setAfter(NO_CONNECT), QUICK_MS);
    return () => clearTimeout(timer);
  }, [after]);
  useCallbackParams((params) => {
    const result = cloudflareToast(params);
    if (!result) return false;
    toast(result);
    if (params.get('cf') === 'connected') {
      setAfter({ connected: true, linking: !params.has('linked') });
    }
    // A request that runs already started after the callback, so its answer is new.
    void qc.invalidateQueries({ queryKey: aiBotKeys.all }, { cancelRefetch: false });
    return true;
  }, CALLBACK_PARAMS);
  return after;
}
