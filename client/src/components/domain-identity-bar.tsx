/**
 * The head of a site page: what the page is, which site, its verification
 * state, when it was last scanned, and the actions of the site. A page report
 * has the same head without a site. It has no card of its own, like the head of
 * the other pages (components/app-page.tsx).
 */
import type { ReactNode } from 'react';
import { ShieldAlert, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface DomainIdentityBarProps {
  /** The h1: the host name on Overview, the name of the part, or the address of the page. */
  title: string;
  /** Missing for a page report: the title says it. */
  hostname?: string;
  /** For the section that this heading names. It can also get the focus. */
  headingId?: string;
  /** Missing for a page report: only a site is verified. */
  verificationStatus?: 'unverified' | 'verified' | 'failed';
  /** ISO timestamp of the latest completed run, when there is one. */
  completedAt: string | null;
  /** A scan runs. `completedAt` is then the older report on show. */
  running?: boolean;
  onRerun?: () => void;
  /** Null hides the button, e.g. while the user still picks sections. */
  rerunLabel?: string | null;
  rerunDisabled?: boolean;
  /** 'default' only where the scan is the main action of the page. */
  rerunVariant?: 'default' | 'outline';
  /** Before the scan button: Share, PDF. */
  actions?: ReactNode;
}

function runStamp(completedAt: string | null, running = false): string {
  if (!completedAt) return running ? 'A site scan is running' : 'No completed scan yet';
  const d = new Date(completedAt);
  const date = d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
  const time = d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
  const report = `Report from ${date} at ${time}`;
  // The scan can also wait for the owner, so not "is running".
  return running ? `${report}. A new scan is not complete yet.` : report;
}

function VerifiedState({ verified }: { verified: boolean }) {
  const Icon = verified ? ShieldCheck : ShieldAlert;
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 text-sm font-medium ${
        verified ? 'text-emerald-700' : 'text-amber-800'
      }`}
    >
      <Icon className="h-4 w-4" aria-hidden />
      {verified ? 'Verified' : 'Not verified'}
    </span>
  );
}

export function DomainIdentityBar(props: DomainIdentityBarProps) {
  const { title, hostname, rerunVariant = 'default' } = props;
  return (
    <div
      className="mb-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-3"
      data-testid="domain-identity-bar"
    >
      <div className="min-w-0">
        <h1
          id={props.headingId}
          tabIndex={props.headingId ? -1 : undefined}
          className="text-2xl font-bold tracking-tight text-slate-900 [overflow-wrap:anywhere] focus:outline-none"
        >
          {title}
        </h1>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-600">
          {hostname && (
            <span className="[overflow-wrap:anywhere]">
              {title === hostname ? 'Site Health Report' : hostname}
            </span>
          )}
          {props.verificationStatus && (
            <VerifiedState verified={props.verificationStatus === 'verified'} />
          )}
          <span data-testid="domain-run-stamp">{runStamp(props.completedAt, props.running)}</span>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {props.actions}
        {props.rerunLabel && (
          <Button
            type="button"
            variant={rerunVariant}
            disabled={props.rerunDisabled}
            onClick={props.onRerun}
            data-testid="button-rerun-site-analysis"
          >
            {props.rerunLabel}
          </Button>
        )}
      </div>
    </div>
  );
}
