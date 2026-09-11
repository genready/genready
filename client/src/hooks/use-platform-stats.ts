import { useQuery } from '@tanstack/react-query';

export interface RenderingFinding {
  framework: string;
  missingPercent: number;
}

export interface PlatformStats {
  recentFindings: RenderingFinding[];
}

/**
 * Public platform stats from GET /api/stats (server-cached for 5 minutes).
 *
 * Currently just the rendering-gap findings for the homepage proof strip.
 * Kept behind react-query so a second consumer shares the one in-flight
 * request rather than firing its own.
 */
export function usePlatformStats() {
  return useQuery<PlatformStats>({
    queryKey: ['/api/stats'],
    queryFn: async () => {
      const res = await fetch('/api/stats');
      if (!res.ok) throw new Error(`stats ${res.status}`);
      const data = await res.json();
      return {
        recentFindings: Array.isArray(data.recentFindings) ? data.recentFindings : [],
      };
    },
  });
}
