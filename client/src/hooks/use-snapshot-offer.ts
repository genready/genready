/** The free AI snapshot on a page report (server/routes/aiSnapshotOffer.ts). */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { SnapshotOffer } from '@shared/aiVisibilityTypes';
import { apiRequest } from '@/lib/queryClient';
import { selfHost } from '@/lib/self-host';
import { aiVisibilityKeys, getData, POLL_MS, readData } from './use-ai-visibility';
import { useAuth } from './use-auth';

const offerPath = (reportId: string) => `/api/report/${reportId}/ai-snapshot`;

/** The person is a part of the key: after sign-up the answer for the visitor must not stay. */
function useOfferKey(reportId: string) {
  const { user } = useAuth();
  return ['ai-snapshot-offer', reportId, user?.id ?? null] as const;
}

export function useSnapshotOffer(reportId: string) {
  const { isLoading } = useAuth();
  return useQuery({
    queryKey: useOfferKey(reportId),
    queryFn: () => getData<SnapshotOffer>(offerPath(reportId)),
    enabled: !isLoading && selfHost() === null,
    // The report is there without the card, so one try is enough.
    retry: false,
    refetchInterval: ({ state }) => {
      const now = state.data?.state;
      return now === 'queued' || now === 'running' ? POLL_MS : false;
    },
  });
}

export function useStartSnapshot(reportId: string) {
  const queryClient = useQueryClient();
  const queryKey = useOfferKey(reportId);
  return useMutation({
    mutationFn: async () => readData<SnapshotOffer>(await apiRequest(offerPath(reportId), 'POST')),
    onSuccess: (offer) => {
      queryClient.setQueryData(queryKey, offer);
      // The click can add a site: the sidebar and the site page read it again.
      void queryClient.invalidateQueries({ queryKey: ['domains'] });
      if (offer.site) {
        void queryClient.invalidateQueries({ queryKey: aiVisibilityKeys.snapshot(offer.site.id) });
      }
    },
  });
}
