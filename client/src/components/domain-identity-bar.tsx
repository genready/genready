/**
 * Identity bar above the Site Health Report hero: which domain this is, its
 * verification state, when it was last run, and the re-run action.
 *
 * Mirrors the single-URL report, where the target (the URL input + Analyze
 * button) also sits in its own bar above the hero card rather than inside it -
 * the hero stays purely about the score and the screenshot.
 */
import { Globe, ShieldCheck, ShieldAlert } from 'lucide-react';

interface DomainIdentityBarProps {
  hostname: string;
  verificationStatus: 'unverified' | 'verified' | 'failed';
  /** ISO timestamp of the latest completed run, when there is one. */
  completedAt: string | null;
  /** Opens the verification modal. Omitted once the domain is verified. */
  onVerify?: () => void;
  onRerun: () => void;
  rerunLabel: string;
  rerunDisabled: boolean;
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

  return (
    <div
      className="bg-white rounded-2xl border border-slate-100 shadow-sm shadow-slate-100/50 p-6 md:p-8 mb-10"
      data-testid="domain-identity-bar"
    >
      <h3 className="text-sm font-medium text-slate-500 mb-5" data-testid="domain-run-stamp">
        Site Health Report &middot; {runStamp(props.completedAt)}
      </h3>

      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3 min-w-0">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-slate-100">
            <Globe className="h-5 w-5 text-slate-500" aria-hidden />
          </span>
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold text-slate-900 truncate" title={props.hostname}>
              {props.hostname}
            </h1>
            <div className="mt-1">
              {verified ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden />
                  Verified
                </span>
              ) : (
                <button
                  type="button"
                  onClick={props.onVerify}
                  className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800 hover:bg-amber-100 transition-colors"
                >
                  <ShieldAlert className="h-3.5 w-3.5" aria-hidden />
                  Not verified &middot; Verify now
                </button>
              )}
            </div>
          </div>
        </div>

        <button
          type="button"
          className="shrink-0 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 text-sm font-medium whitespace-nowrap"
          disabled={props.rerunDisabled}
          onClick={props.onRerun}
          data-testid="button-rerun-site-analysis"
        >
          {props.rerunLabel}
        </button>
      </div>
    </div>
  );
}
