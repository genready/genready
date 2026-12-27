/**
 * Real rendering-gap readings from recent scans, shown under the
 * vibe-coding section on the homepage.
 *
 * Reads GET /api/stats through the shared usePlatformStats hook, which the
 * trust strip already calls - so this adds no network request of its own.
 * Renders nothing at all until findings arrive, and nothing ever if there
 * are none, so it can never push the page around or show an empty shell.
 */
import { usePlatformStats } from '@/hooks/use-platform-stats';

const FRAMEWORK_TONE: Record<string, string> = {
  'Next.js': 'text-slate-700',
  React: 'text-sky-700',
  'Vue/Nuxt': 'text-emerald-700',
  Angular: 'text-rose-700',
  SvelteKit: 'text-orange-700',
  Remix: 'text-violet-700',
  Astro: 'text-violet-700',
};

export function RenderingGapProofStrip() {
  const { data } = usePlatformStats();
  const findings = data?.recentFindings ?? [];

  if (findings.length === 0) return null;

  return (
    <div className="mt-14 border-t border-slate-200 pt-8">
      <p className="mb-4 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
        From recent scans
      </p>
      <ul className="flex flex-wrap gap-2.5">
        {findings.map((f, i) => (
          <li
            key={`${f.framework}-${f.missingPercent}-${i}`}
            className="flex items-baseline gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 shadow-sm"
          >
            <span
              className={`font-mono text-[13px] font-medium ${
                FRAMEWORK_TONE[f.framework] ?? 'text-slate-700'
              }`}
            >
              {f.framework}
            </span>
            <span className="font-mono text-[15px] font-bold tabular-nums text-red-600">
              {f.missingPercent}%
            </span>
            <span className="text-[13px] text-slate-500">needs JavaScript</span>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-slate-500">
        Measured readings from pages people scanned. No site is identified.
      </p>
    </div>
  );
}
