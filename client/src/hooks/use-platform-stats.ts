import { useQuery } from '@tanstack/react-query';

export interface RenderingFinding {
  framework: string;
  missingPercent: number;
}

export interface PlatformStats {
  totalScans: number;
  avgScanTime: number;
  recentFindings: RenderingFinding[];
}

/**
 * Public platform stats from GET /api/stats (server-cached for 5 minutes).
 *
 * Shared by the trust strip and the rendering-gap proof strip. Going through
 * react-query means both components read one in-flight request rather than
 * firing their own - the homepage pays for a single fetch no matter how many
 * places render a number from it.
 */
export function usePlatformStats() {
  return useQuery<PlatformStats>({
    queryKey: ['/api/stats'],
    queryFn: async () => {
      const res = await fetch('/api/stats');
      if (!res.ok) throw new Error(`stats ${res.status}`);
      const data = await res.json();
      return {
        totalScans: data.totalScans ?? 0,
        avgScanTime: data.avgScanTime ?? 3.8,
        recentFindings: Array.isArray(data.recentFindings) ? data.recentFindings : [],
      };
    },
  });
}
