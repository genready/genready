import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import type { BillingInterval, PlanName } from '@shared/plans';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  SUBSCRIPTION_KEY,
  billingApi,
  formatBillingDate,
  targetName,
  type PendingChange as PendingChangeView,
} from '@/lib/api-billing';
import { refreshPlanQueries } from '@/lib/planSync';

/** A downgrade that waits for the end of the paid period, with a way to cancel it. */
export function PendingChange({
  pendingChange,
  current,
}: {
  pendingChange: PendingChangeView;
  /** The plan the person pays for now. Lets the line name the interval when only that changes. */
  current: { plan: PlanName; interval: BillingInterval };
}) {
  const queryClient = useQueryClient();
  const pausing = pendingChange.pausing ?? [];
  const [error, setError] = useState<string | null>(null);
  const undo = useMutation({
    mutationFn: () => billingApi.undo(),
    onSuccess: async () => {
      setError(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: SUBSCRIPTION_KEY }),
        queryClient.invalidateQueries({ queryKey: ['domains'] }),
        refreshPlanQueries(queryClient),
      ]);
    },
    onError: (err: unknown) =>
      setError(err instanceof Error ? err.message : 'We could not cancel the change. Try again.'),
  });

  return (
    <div className="space-y-2 rounded-lg border border-slate-200 p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-slate-900">
          {`Changes to ${targetName(current, pendingChange)} on ${formatBillingDate(pendingChange.appliesAt)}.`}
          {pausing.length > 0 &&
            ` These sites pause then: ${pausing.map((site) => site.hostname).join(', ')}.`}
        </p>
        <Button
          variant="outline"
          size="sm"
          disabled={undo.isPending}
          onClick={() => undo.mutate()}
          data-testid="button-undo-plan-change"
        >
          {undo.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          Keep my current plan
        </Button>
      </div>
      {error && (
        <Alert variant="destructive" className="text-sm">
          {error}
        </Alert>
      )}
    </div>
  );
}
