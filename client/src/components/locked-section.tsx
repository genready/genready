import type { ReactNode } from 'react';
import type { UpgradeFeature } from '@shared/analyticsEvents';
import { Lock } from 'lucide-react';
import { Link } from 'wouter';
import { Button } from '@/components/ui/button';
import { CloudOnly } from '@/components/cloud-only';
import { useUpgradePromptShown } from '@/hooks/use-upgrade-prompt-shown';

interface LockedSectionProps {
  feature: UpgradeFeature;
  /** False while the part is closed: it stays in the page, but nobody sees it. */
  isOpen: boolean;
  title: string;
  /** What the user gets by upgrading, one sentence. */
  teaser: string;
  isAuthenticated: boolean;
  /**
   * Optional custom blurred preview. Defaults to a few generic skeleton
   * rows when omitted.
   */
  children?: ReactNode;
  testId?: string;
  /** 'outline' beside another main button: a view has only one. */
  buttonVariant?: 'default' | 'outline';
}

/**
 * Stands in for a part of the report that needs a paid plan: a blurred teaser
 * and a link to the plans. A visitor goes there too, not to sign-up: a free
 * account does not open these parts.
 */
export function LockedSection({
  feature,
  isOpen,
  title,
  teaser,
  isAuthenticated,
  children,
  testId,
  buttonVariant,
}: LockedSectionProps) {
  useUpgradePromptShown(feature, isOpen);
  return (
    <CloudOnly>
      <div
        data-testid={testId ?? 'locked-section'}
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
            <Link href="/pricing" data-testid="button-locked-section-cta">
              {isAuthenticated ? 'Upgrade to unlock' : 'See plans'}
            </Link>
          </Button>
        </div>
      </div>
    </CloudOnly>
  );
}
