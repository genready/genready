/**
 * What the site page shows while discovery reads the sitemap and samples
 * pages. Discovery reports no progress until it finishes, and a large site
 * takes minutes, so a static "Scanning sitemap..." looked stuck. A running
 * clock shows the scan is alive, and the hint sets the expectation.
 */
import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';

/** After this, the hint says the site takes longer than usual. */
const USUAL_DISCOVERY_MS = 3 * 60 * 1000;

export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return minutes > 0 ? `${minutes} min ${seconds} s` : `${seconds} s`;
}

interface SiteDiscoveryProgressProps {
  /** ISO timestamp the run was created at. */
  startedAt: string;
  /** Fixed clock for tests; omitted, the clock ticks every second. */
  now?: number;
}

export function SiteDiscoveryProgress({ startedAt, now }: SiteDiscoveryProgressProps) {
  const [tick, setTick] = useState(() => now ?? Date.now());

  useEffect(() => {
    if (now !== undefined) return;
    const timer = setInterval(() => setTick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [now]);

  const elapsed = (now ?? tick) - Date.parse(startedAt);
  const overdue = elapsed > USUAL_DISCOVERY_MS;

  return (
    <div
      className="py-12 px-6 text-center border border-dashed border-slate-300 rounded-2xl bg-white"
      data-testid="site-discovery-progress"
    >
      <Loader2
        className="mx-auto mb-3 h-6 w-6 text-blue-600 motion-safe:animate-spin"
        aria-hidden
      />
      {/* Only the title is a live region: a clock that ticks every second must not be announced. */}
      <div role="status" className="text-lg font-medium text-slate-800">
        Finding the pages on your site
      </div>
      <div className="mt-1 text-sm text-slate-600">
        We read your sitemap and look at sample pages.{' '}
        <span className="tabular-nums whitespace-nowrap">
          Running for {formatElapsed(elapsed)}.
        </span>
      </div>
      <div className="mt-3 text-xs text-slate-500">
        {overdue
          ? 'This site takes longer than usual. The scan continues.'
          : 'Large sites can take up to 3 minutes.'}{' '}
        You can leave this page. The scan continues without you.
      </div>
    </div>
  );
}
