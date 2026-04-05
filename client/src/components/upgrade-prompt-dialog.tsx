import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Link } from 'wouter';
import { TrendingUp } from 'lucide-react';

interface UpgradePromptDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  used?: number;
  limit?: number;
  plan?: string;
}

export function UpgradePromptDialog({
  open,
  onOpenChange,
  used,
  limit,
  plan,
}: UpgradePromptDialogProps) {
  const isFree = !plan || plan === 'free';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader className="text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-amber-50">
            <TrendingUp className="h-6 w-6 text-amber-600" />
          </div>
          <DialogTitle className="text-xl">
            {isFree ? 'Upgrade for more scans' : 'Monthly scan limit reached'}
          </DialogTitle>
          <DialogDescription className="text-base mt-2">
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
              ? 'Upgrade to a paid plan for up to 1,000 scans per month.'
              : 'Upgrade your plan to get more scans.'}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3 mt-4">
          <Button asChild className="w-full" size="lg">
            <Link href="/pricing">View Plans</Link>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onOpenChange(false)}
            className="text-slate-500"
          >
            Maybe later
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
