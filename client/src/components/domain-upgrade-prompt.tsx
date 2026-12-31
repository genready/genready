import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Link } from 'wouter';
import { Globe } from 'lucide-react';
import { describeAddDomainError } from '@/lib/add-domain-errors';
import { useFocusReturn } from '@/hooks/use-focus-return';
import { useUpgradePromptShown } from '@/hooks/use-upgrade-prompt-shown';
import { CloudOnly } from '@/components/cloud-only';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The account plan. Unknown is worded like Free. */
  plan?: string | null;
  /** End of the account's trial (ISO string). An Agency trial holds 10 sites. */
  trialEndsAt?: string | null;
}

export function DomainUpgradePrompt({ open, onOpenChange, plan, trialEndsAt }: Props) {
  useUpgradePromptShown('site_limit', open);
  const view = describeAddDomainError('domain_limit_reached', plan ?? 'free', { trialEndsAt });
  const focusReturn = useFocusReturn();
  return (
    <CloudOnly>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-md" {...focusReturn}>
          <DialogHeader className="text-center">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-blue-50">
              <Globe className="h-6 w-6 text-blue-600" />
            </div>
            <DialogTitle className="text-xl">You have reached your site limit</DialogTitle>
            <DialogDescription className="text-base mt-2">{view.text}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3 mt-4">
            {view.upgrade && (
              <Button asChild className="w-full" size="lg">
                <Link href="/pricing">See plans</Link>
              </Button>
            )}
            <Button variant="ghost" className="w-full" onClick={() => onOpenChange(false)}>
              Maybe later
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </CloudOnly>
  );
}
