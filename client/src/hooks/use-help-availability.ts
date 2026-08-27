import { useCallback, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { metricHelpContent } from '@/lib/metric-help';
import { buildHelpKeySet, hasHelpFor } from '@/lib/help-availability';

/**
 * Cached lookup for "does this metric have a help article?".
 *
 * Fired once per provider mount rather than lazily per button, so the keys are
 * usually cached before any Learn more control is on screen. staleTime Infinity
 * because the answer only changes when an article is published.
 */
export function useHelpAvailability(): { hasHelp: (metricKey: string) => boolean } {
  const { data } = useQuery<{ keys: string[] }>({
    queryKey: ['/api/help/keys'],
    queryFn: async () => {
      const res = await fetch('/api/help/keys');
      if (!res.ok) throw new Error('Failed to load help keys');
      return res.json();
    },
    staleTime: Infinity,
    gcTime: 1000 * 60 * 60,
    retry: false,
  });

  const keys = useMemo(() => buildHelpKeySet(data?.keys, Object.keys(metricHelpContent)), [data]);

  return {
    hasHelp: useCallback((metricKey: string) => hasHelpFor(keys, metricKey), [keys]),
  };
}
