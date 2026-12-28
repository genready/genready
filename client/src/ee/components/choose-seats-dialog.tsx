import { useId, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { ErrorNote } from './error-note';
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
import { cn } from '@/lib/utils';
import { TEAM_KEY, teamApi, type TeamMember } from '../lib/api-team';

export interface ChooseSeatsDialogProps {
  members: TeamMember[];
  /** How many members can be active: the seats of the plan, less the owner's own. */
  limit: number;
}

const activeIds = (members: TeamMember[]) =>
  members.filter((m) => !m.suspended).map((m) => m.userId);

/** "Choose who keeps a seat": swap which members are active, within the plan. */
export function ChooseSeatsDialog({ members, limit }: ChooseSeatsDialogProps) {
  const baseId = useId();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const keep = picked ?? activeIds(members);
  // The server gives a free seat to a paused member at once, oldest first: the
  // pick, a remove and a leave fit the seats, and an invite, accept or resend
  // fits them before it takes a seat. So with a paused member the pick must
  // fill every free seat, or the save would undo it.
  const hasPaused = members.some((m) => m.suspended);
  const need = Math.min(limit, members.length);
  const complete = hasPaused ? keep.length === need : keep.length <= limit;
  const save = useMutation({
    mutationFn: teamApi.setActive,
    onSuccess: (view) => {
      queryClient.setQueryData(TEAM_KEY, view);
      setOpen(false);
    },
    onError: (err: unknown) =>
      setError(err instanceof Error ? err.message : 'We could not save your choice. Try again.'),
  });

  const toggle = (userId: string, checked: boolean) =>
    setPicked(
      checked
        ? members.filter((m) => keep.includes(m.userId) || m.userId === userId).map((m) => m.userId)
        : keep.filter((id) => id !== userId),
    );

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setPicked(null);
          setError(null);
          save.reset();
        }
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          Choose who keeps a seat
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Choose who keeps a seat</DialogTitle>
          <DialogDescription>
            Members without a seat are paused. They keep their account and come back when you give
            them a seat.
          </DialogDescription>
        </DialogHeader>
        <fieldset className="min-w-0 rounded-lg border border-slate-200 p-4">
          <legend className="px-1 text-sm font-medium text-slate-900">
            Seats for members: {limit}
          </legend>
          <ul className="mt-1 max-h-56 space-y-1 overflow-y-auto">
            {members.map((m) => {
              const id = `${baseId}-${m.userId}`;
              const checked = keep.includes(m.userId);
              return (
                <li key={m.userId}>
                  <label
                    htmlFor={id}
                    className="flex cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 max-md:min-h-11 text-sm text-slate-800 hover:bg-slate-50 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60"
                  >
                    <input
                      id={id}
                      type="checkbox"
                      className="h-4 w-4 accent-primary"
                      checked={checked}
                      disabled={!checked && keep.length >= limit}
                      onChange={(e) => toggle(m.userId, e.target.checked)}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block break-words">{m.name}</span>
                      <span className="block break-words text-xs text-slate-500">{m.email}</span>
                    </span>
                    {m.suspended && (
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">
                        Paused
                      </span>
                    )}
                  </label>
                </li>
              );
            })}
          </ul>
          <p
            className={cn(
              'mt-2 text-xs',
              keep.length <= limit ? 'text-slate-500' : 'text-amber-700',
            )}
            aria-live="polite"
          >
            {keep.length} of {limit} selected
          </p>
          {hasPaused && (
            <p className="mt-1 text-xs text-slate-500">
              Pick {need} {need === 1 ? 'person' : 'people'}. Free seats go to paused members,
              oldest first.
            </p>
          )}
        </fieldset>
        {error && <ErrorNote>{error}</ErrorNote>}
        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" size="sm" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            size="sm"
            disabled={save.isPending || !complete}
            onClick={() => {
              setError(null);
              save.mutate(keep);
            }}
          >
            {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
