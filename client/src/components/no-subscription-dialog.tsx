import { Link } from 'wouter';
import { ArrowUpRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { CloudOnly } from '@/components/cloud-only';

interface NoSubscriptionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Shown when "Manage Subscription" is clicked but Polar has no matching
 * subscription for the account (local plan state drifted from Polar's).
 */
export function NoSubscriptionDialog({ open, onOpenChange }: NoSubscriptionDialogProps) {
  return (
    <CloudOnly>
      <AlertDialog open={open} onOpenChange={onOpenChange}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>You don't have an active subscription</AlertDialogTitle>
            <AlertDialogDescription>
              You'll need to subscribe to a plan before you can manage billing. Pick a plan to get
              started.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Not now</AlertDialogCancel>
            <Button data-testid="button-no-subscription-upgrade" asChild>
              <Link href="/pricing">
                <ArrowUpRight className="mr-2 h-4 w-4" />
                Upgrade plan
              </Link>
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </CloudOnly>
  );
}
