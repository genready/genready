import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { SUBSCRIPTION_KEY, billingApi } from '@/lib/api-billing';
import { SitePicker, type PickerSite } from './site-picker';

export interface PickSitesDialogProps {
  /** The person's live sites, paused or not. */
  sites: PickerSite[];
  /** How many sites the plan runs. */
  limit: number;
  /** Shown on the button that opens the dialog. */
  triggerClassName?: string;
}

const activeIds = (sites: PickerSite[]) => sites.filter((s) => !s.pausedAt).map((s) => s.id);

/** "Pick the sites to keep": swap which sites run, within the plan limit. */
export function PickSitesDialog({ sites, limit, triggerClassName }: PickSitesDialogProps) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const keep = picked ?? activeIds(sites);
  const pick = useMutation({
    mutationFn: (ids: string[]) => billingApi.pickSites(ids),
    onSuccess: async () => {
      setOpen(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['domains'] }),
        // Prefix match: every open site page, whose notice and buttons follow pausedAt.
        queryClient.invalidateQueries({ queryKey: ['domain'] }),
        queryClient.invalidateQueries({ queryKey: SUBSCRIPTION_KEY }),
      ]);
    },
    onError: (err: unknown) =>
      setError(err instanceof Error ? err.message : 'We could not save your choice. Try again.'),
  });
  const canConfirm = keep.length >= 1 && keep.length <= limit && !pick.isPending;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setPicked(null);
          setError(null);
          pick.reset();
        }
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className={triggerClassName}>
          Pick the sites to keep
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Pick the sites to keep</DialogTitle>
          <DialogDescription>
            GenReady tracks and checks these sites. Sites over your plan limit pause and keep their
            data.
          </DialogDescription>
        </DialogHeader>
        <SitePicker sites={sites} limit={limit} value={keep} onChange={setPicked} exact={false} />
        {error && (
          <Alert variant="destructive" className="text-sm">
            {error}
          </Alert>
        )}
        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" size="sm" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            size="sm"
            disabled={!canConfirm}
            onClick={() => {
              setError(null);
              pick.mutate(keep);
            }}
          >
            {pick.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Keep these sites
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
