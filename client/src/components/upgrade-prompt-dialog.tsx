import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Link } from 'wouter';
import { TrendingUp, Clock } from 'lucide-react';
import { CloudOnly } from '@/components/cloud-only';
import { useUpgradePromptShown } from '@/hooks/use-upgrade-prompt-shown';

interface UpgradePromptDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  used?: number;
  limit?: number;
  plan?: string;
  reason?: 'daily_exhausted' | 'monthly_exhausted';
  resetAt?: string | null;
}

export function UpgradePromptDialog({
  open,
  onOpenChange,
  used,
  limit,
  plan,
  reason,
  resetAt,
}: UpgradePromptDialogProps) {
  useUpgradePromptShown('scan_limit', open);
  const isFree = !plan || plan === 'free';
  const isDaily = reason === 'daily_exhausted';

  // The daily fair-use guardrail resets at midnight UTC; show it in the
  // viewer's local time so "resets at" reads naturally.
  let resetTimeText: string | null = null;
  if (isDaily && resetAt) {
    const resetDate = new Date(resetAt);
    if (!isNaN(resetDate.getTime())) {
      // ssr-safe: resetAt exists only after a quota error in the browser.
      resetTimeText = resetDate.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    }
  }

  return (
    <CloudOnly>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader className="text-center">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-amber-50">
              {isDaily ? (
                <Clock className="h-6 w-6 text-amber-600" />
              ) : (
                <TrendingUp className="h-6 w-6 text-amber-600" />
              )}
            </div>
            <DialogTitle className="text-xl">
              {isDaily
                ? "Today's scan limit reached"
                : isFree
                  ? 'Upgrade for more scans'
                  : 'Monthly scan limit reached'}
            </DialogTitle>
            <DialogDescription className="text-base mt-2">
              {isDaily ? (
                <>
                  {resetTimeText ? `Your daily limit resets at ${resetTimeText}. ` : ''}
                  Upgrade to skip the wait and scan as often as you need.
                </>
              ) : (
                <>
                  {limit != null && used != null ? (
                    <>
                      You've used{' '}
                      <span className="font-semibold text-slate-900">
                        {used} / {limit}
                      </span>{' '}
                      scans this billing period.{' '}
                    </>
                  ) : (
                    <>You've reached your monthly scan limit. </>
                  )}
                  {isFree
                    ? 'Upgrade to a paid plan to keep scanning.'
                    : 'Upgrade your plan to get more scans.'}
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3 mt-4">
            <Button asChild className="w-full" size="lg">
              <Link href="/pricing">See plans</Link>
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </CloudOnly>
  );
}
