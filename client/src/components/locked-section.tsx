import type { ReactNode } from 'react';
import { Lock } from 'lucide-react';
import { Link } from 'wouter';
import { Button } from '@/components/ui/button';
import type { ReportSectionId } from '@shared/reportSections';
import { CloudOnly } from '@/components/cloud-only';

interface LockedSectionProps {
  /** Which report section this teaser stands in for (used for the test id). */
  sectionId?: ReportSectionId;
  title: string;
  /** What the user gets by upgrading, one sentence. */
  teaser: string;
  isAuthenticated: boolean;
  /**
   * Optional custom blurred preview. Defaults to a few generic skeleton
   * rows when omitted.
   */
  children?: ReactNode;
  /** Free-form test id for locked surfaces that are not a ReportSectionId
   *  (e.g. the recurring-monitoring upsell). Overrides the sectionId-derived id. */
  testId?: string;
  /** 'outline' beside another main button: a view has only one. */
  buttonVariant?: 'default' | 'outline';
}

/**
 * Paywall placeholder for a locked report section: a blurred teaser plus an
 * upgrade (signed-in) or sign-up (anonymous) CTA. Never renders raw missing
 * data - this is the only UI a locked viewer sees for a gated section.
 */
export function LockedSection({
  sectionId,
  title,
  teaser,
  isAuthenticated,
  children,
  testId,
  buttonVariant,
}: LockedSectionProps) {
  const returnTo =
    typeof window !== 'undefined'
      ? encodeURIComponent(window.location.pathname + window.location.search)
      : '';
  const href = isAuthenticated ? '/pricing' : `/auth/register?returnTo=${returnTo}`;

  return (
    <CloudOnly>
      <div
        data-testid={testId ?? (sectionId ? `locked-section-${sectionId}` : 'locked-section')}
        className="relative mb-10 overflow-hidden rounded-xl border-0 bg-white p-8 shadow-lg shadow-slate-200/50 md:p-10"
      >
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 select-none p-8 opacity-40 blur-sm md:p-10"
        >
          {children ?? (
            <div className="space-y-3">
              <div className="h-4 w-3/4 rounded bg-slate-200" />
              <div className="h-4 w-2/3 rounded bg-slate-200" />
              <div className="h-4 w-full rounded bg-slate-200" />
              <div className="h-4 w-4/5 rounded bg-slate-200" />
            </div>
          )}
        </div>
        <div className="relative flex flex-col items-center justify-center gap-2 px-6 text-center">
          <div className="mb-1 flex h-10 w-10 items-center justify-center rounded-full bg-slate-100">
            <Lock className="h-5 w-5 text-slate-500" aria-hidden />
          </div>
          <p className="font-semibold text-slate-900">{title}</p>
          <p className="max-w-sm text-sm text-slate-500">{teaser}</p>
          <Button asChild size="sm" variant={buttonVariant} className="mt-2">
            <Link href={href} data-testid="button-locked-section-cta">
              {isAuthenticated ? 'Upgrade to unlock' : 'Sign up to unlock'}
            </Link>
          </Button>
        </div>
      </div>
    </CloudOnly>
  );
}
