/**
 * Shown in place of the daily chart on the free plan, and whenever the
 * server answers PLAN_REQUIRED. Fires `search_console_upgrade_prompt_seen`
 * once per mount.
 */
import { useEffect, useRef } from 'react';
import { Link } from 'wouter';
import { trackEvent } from '@/lib/analytics';
import { CloudOnly } from '@/components/cloud-only';

/** A quiet sketch of the paid chart: two lines and one fix marker. */
function ChartSketch() {
  return (
    <svg
      viewBox="0 0 160 64"
      className="h-16 w-40 shrink-0 text-indigo-300"
      aria-hidden
      focusable="false"
    >
      <line
        x1="96"
        y1="4"
        x2="96"
        y2="60"
        stroke="#f59e0b"
        strokeWidth="1.5"
        strokeDasharray="3 3"
      />
      <polyline
        points="0,50 16,46 32,48 48,42 64,44 80,40 96,38 112,26 128,22 144,16 160,12"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <polyline
        points="0,56 16,55 32,56 48,53 64,54 80,52 96,52 112,46 128,45 144,42 160,40"
        fill="none"
        stroke="#cbd5e1"
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function SearchConsoleUpgradeCard({ domainId }: { domainId: string }) {
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    trackEvent('search_console_upgrade_prompt_seen', { domainId });
  }, [domainId]);

  return (
    <CloudOnly>
      <div
        className="flex flex-col gap-4 rounded-xl border border-dashed border-indigo-200 bg-indigo-50/40 p-4 sm:flex-row sm:items-center sm:p-5"
        data-testid="gsc-upgrade"
      >
        <ChartSketch />
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold text-slate-900">See what each fix changed</h3>
          <p className="mt-1 text-sm text-slate-600">
            Paid plans keep your Google numbers every day: AI clicks and impressions for up to 16
            months, and the 28 days before and after each fix.
          </p>
        </div>
        <Link
          href="~/pricing"
          className="inline-flex shrink-0 items-center justify-center rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
        >
          See plans
        </Link>
      </div>
    </CloudOnly>
  );
}
