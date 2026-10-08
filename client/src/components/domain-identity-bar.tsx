/**
 * Identity bar above the Site Health Report hero: which domain this is, its
 * verification state, when it was last run, and the re-run action.
 *
 * Mirrors the single-URL report, where the target (the URL input + Analyze
 * button) also sits in its own bar above the hero card rather than inside it -
 * the hero stays purely about the score and the screenshot.
 */
import type { ReactNode } from 'react';
import { Globe, ShieldCheck, ShieldAlert } from 'lucide-react';

interface DomainIdentityBarProps {
  hostname: string;
  verificationStatus: 'unverified' | 'verified' | 'failed';
  /** ISO timestamp of the latest completed run, when there is one. */
  completedAt: string | null;
  /** Opens the verification modal. Omitted once the domain is verified. */
  onVerify?: () => void;
  onRerun: () => void;
  /** Null hides the button, e.g. while the user still picks sections. */
  rerunLabel: string | null;
  rerunDisabled: boolean;
  /**
   * Secondary actions rendered immediately left of the primary re-run button.
   * A slot rather than named props so this bar stays generic: the PDF export
   * keeps its handler, loading state and plan gate in the dashboard, which is
   * where that logic already lives.
   */
  actions?: ReactNode;
  /**
   * The overflow menu, rendered last so it is the right-most control and
   * never sits between the user and the primary action.
   */
  menu?: ReactNode;
}

function runStamp(completedAt: string | null): string {
  if (!completedAt) return 'No completed run yet';
  const d = new Date(completedAt);
  const date = d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
  const time = d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
  return `Report from ${date} at ${time}`;
}

export function DomainIdentityBar(props: DomainIdentityBarProps) {
  const verified = props.verificationStatus === 'verified';

  // One row instead of three stacked blocks. The eyebrow, the hostname, the
  // verification state and the run stamp all fit on a single line at desktop
  // width, which is what this bar is for - identifying the report, not
  // occupying the top third of the screen above it.
  return (
    <div
      className="bg-white rounded-2xl border border-slate-100 shadow-sm shadow-slate-100/50 px-5 py-3.5 mb-6"
      data-testid="domain-identity-bar"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-100">
          <Globe className="h-4 w-4 text-slate-500" aria-hidden />
        </span>

        <div className="min-w-0 flex items-baseline gap-2">
          <h1 className="text-xl font-semibold text-slate-900 truncate" title={props.hostname}>
            {props.hostname}
          </h1>
          <span className="text-xs text-slate-600 whitespace-nowrap hidden sm:inline">
            Site Health Report
          </span>
        </div>

        {verified ? (
          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 shrink-0">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden />
            Verified
          </span>
        ) : (
          <button
            type="button"
            onClick={props.onVerify}
            className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 hover:bg-amber-100 transition-colors shrink-0"
          >
            <ShieldAlert className="h-3.5 w-3.5" aria-hidden />
            Not verified
          </button>
        )}

        <div className="ml-auto flex items-center gap-3">
          <span
            className="text-xs text-slate-600 whitespace-nowrap hidden md:inline"
            data-testid="domain-run-stamp"
          >
            {runStamp(props.completedAt)}
          </span>
          {props.actions}
          {props.rerunLabel && (
            <button
              type="button"
              className="shrink-0 px-3 py-1.5 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 text-sm font-medium whitespace-nowrap"
              disabled={props.rerunDisabled}
              onClick={props.onRerun}
              data-testid="button-rerun-site-analysis"
            >
              {props.rerunLabel}
            </button>
          )}
          {props.menu}
        </div>
      </div>
    </div>
  );
}
