import { useQuery } from '@tanstack/react-query';
import { SUBSCRIPTION_KEY, billingApi } from '@/lib/api-billing';

/**
 * The plan's site limit, from the same query the billing page uses. Each call
 * reaches Polar, so a screen asks only when a paused site makes the answer matter.
 */
export function useSiteLimit(enabled: boolean) {
  const { data } = useQuery({
    queryKey: SUBSCRIPTION_KEY,
    queryFn: billingApi.subscription,
    enabled,
  });
  return {
    limit: data?.siteLimit ?? null,
    pausedCount: data?.sites.paused ?? 0,
  };
}
