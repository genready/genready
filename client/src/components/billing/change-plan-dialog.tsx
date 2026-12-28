import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import {
  PLANS,
  SOLD_PAID_PLAN_NAMES,
  isUpgrade,
  type BillingInterval,
  type PlanFamily,
  type SoldPaidPlan,
} from '@shared/plans';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import {
  SUBSCRIPTION_KEY,
  billingApi,
  formatBillingDate,
  planSummary,
  targetName,
  type ChangePlanInput,
  type ChangePlanResult,
  type SubscriptionView,
} from '@/lib/api-billing';
import { formatMoney } from '@/lib/currency';
import { refreshPlanQueries } from '@/lib/planSync';
import { cn } from '@/lib/utils';
import { SitePicker, oldestSiteIds, type PickerSite } from './site-picker';

export interface ChangePlanDialogProps {
  subscription: SubscriptionView;
  /** The person's live sites (paused or not), not the archived ones. */
  sites: PickerSite[];
}

type Family = Extract<PlanFamily, 'pro' | 'agency'>;
const FAMILIES: Family[] = ['pro', 'agency'];

const sizesOf = (family: Family): SoldPaidPlan[] =>
  SOLD_PAID_PLAN_NAMES.filter((name) => PLANS[name].family === family);
const sitesOf = (plan: SoldPaidPlan): number => PLANS[plan].monitoredDomains;
const siteWord = (n: number) => `${n} ${n === 1 ? 'site' : 'sites'}`;

/** The size of `family` closest to `sites`, so a tab switch lands on a sensible plan. */
function closestSize(family: Family, sites: number): SoldPaidPlan {
  return sizesOf(family).reduce((best, name) =>
    Math.abs(sitesOf(name) - sites) < Math.abs(sitesOf(best) - sites) ? name : best,
  );
}

const choiceClass = (selected: boolean) =>
  cn(
    'rounded-md border px-3 py-2 max-md:min-h-11 text-left text-sm transition-colors',
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
    selected
      ? 'border-primary bg-blue-50 text-slate-900 ring-1 ring-primary'
      : 'border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-slate-50',
  );

export function ChangePlanDialog({ subscription, sites }: ChangePlanDialogProps) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const current = subscription.plan as SoldPaidPlan;
  const [open, setOpen] = useState(false);
  const [family, setFamily] = useState<Family>(PLANS[current].family as Family);
  const [target, setTarget] = useState<SoldPaidPlan>(current);
  const [billing, setBilling] = useState<BillingInterval>(subscription.interval);
  const [picked, setPicked] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const limit = sitesOf(target);
  const same = target === current && billing === subscription.interval;
  const upgrade = isUpgrade(
    { plan: current, interval: subscription.interval },
    { plan: target, interval: billing },
  );
  const needsPick = !same && !upgrade && sites.length > limit;
  const keep = picked ?? oldestSiteIds(sites, limit);
  const date = formatBillingDate(subscription.currentPeriodEnd);
  const trialDate =
    subscription.status === 'trialing' && subscription.trialEnd
      ? formatBillingDate(subscription.trialEnd)
      : null;
  const pausing = needsPick ? sites.filter((s) => !keep.includes(s.id)).map((s) => s.hostname) : [];

  const change = useMutation({
    mutationFn: (input: ChangePlanInput) => billingApi.change(input),
    onSuccess: async (result: ChangePlanResult) => {
      setOpen(false);
      toast(changedMessage(result));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: SUBSCRIPTION_KEY }),
        queryClient.invalidateQueries({ queryKey: ['domains'] }),
        refreshPlanQueries(queryClient),
      ]);
    },
    onError: (err: unknown) =>
      setError(err instanceof Error ? err.message : 'We could not change the plan. Try again.'),
  });

  function reset() {
    setFamily(PLANS[current].family as Family);
    setTarget(current);
    setBilling(subscription.interval);
    setPicked(null);
    setError(null);
    change.reset();
  }

  function pickTarget(next: SoldPaidPlan) {
    setTarget(next);
    setPicked(null);
    setError(null);
  }

  function pickFamily(next: Family) {
    setFamily(next);
    pickTarget(next === PLANS[current].family ? current : closestSize(next, sitesOf(target)));
  }

  function submit() {
    setError(null);
    change.mutate({
      plan: target,
      interval: billing,
      ...(needsPick ? { keepDomainIds: keep } : {}),
    });
  }

  const canConfirm = !same && !change.isPending && (!needsPick || keep.length === limit);
  const targetLabel = targetName(
    { plan: current, interval: subscription.interval },
    { plan: target, interval: billing },
  );
  const label = same
    ? 'This is your plan'
    : upgrade
      ? `Change now to ${targetLabel}`
      : `Change on ${date} to ${targetLabel}`;

  function changedMessage(result: ChangePlanResult) {
    if (result.effective === 'now') {
      const trial = trialDate ? ` Your trial runs until ${trialDate}.` : '';
      return { title: 'Plan changed', description: `Your plan is now ${targetLabel}.${trial}` };
    }
    const when = result.appliesAt ? formatBillingDate(result.appliesAt) : date;
    return {
      title: 'Plan change scheduled',
      description: `Your plan changes to ${targetLabel} on ${when}.`,
    };
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) reset();
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" data-testid="button-change-plan">
          Change plan
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Change plan</DialogTitle>
          <DialogDescription>
            {`Now: ${planSummary(current, subscription.interval)}`}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div role="group" aria-label="Plan" className="grid grid-cols-2 gap-2">
            {FAMILIES.map((name) => (
              <button
                key={name}
                type="button"
                aria-pressed={family === name}
                className={choiceClass(family === name)}
                onClick={() => pickFamily(name)}
              >
                {PLANS[sizesOf(name)[0]].label}
              </button>
            ))}
          </div>

          <div role="group" aria-label="Number of sites" className="grid grid-cols-3 gap-2">
            {sizesOf(family).map((name) => {
              const price =
                billing === 'year'
                  ? `${formatMoney(PLANS[name].annualPrice, 'USD')}/yr`
                  : `${formatMoney(PLANS[name].monthlyPrice, 'USD')}/mo`;
              return (
                <button
                  key={name}
                  type="button"
                  aria-pressed={target === name}
                  className={choiceClass(target === name)}
                  onClick={() => pickTarget(name)}
                >
                  <span className="block font-medium">{siteWord(sitesOf(name))}</span>
                  <span className="block text-xs text-slate-600">{price}</span>
                </button>
              );
            })}
          </div>

          <div role="group" aria-label="Billing period" className="grid grid-cols-2 gap-2">
            {(
              [
                ['month', 'Monthly'],
                ['year', 'Annual, 2 months free'],
              ] as const
            ).map(([value, text]) => (
              <button
                key={value}
                type="button"
                aria-pressed={billing === value}
                className={choiceClass(billing === value)}
                onClick={() => {
                  setBilling(value);
                  setError(null);
                }}
              >
                {text}
              </button>
            ))}
          </div>

          {needsPick && (
            <SitePicker sites={sites} limit={limit} value={keep} onChange={setPicked} />
          )}

          {!same && !upgrade && (
            <p className="text-sm text-slate-600">
              {pausing.length > 0
                ? `You keep your current plan until ${date}. Then these sites pause: ${pausing.join(', ')}. Paused sites keep their data.`
                : `You keep your current plan until ${date}.`}
            </p>
          )}

          {!same && upgrade && trialDate && (
            <p className="text-sm text-slate-600">
              {`Your trial continues until ${trialDate}. The first charge is on that day.`}
            </p>
          )}

          {error && (
            <Alert variant="destructive" className="text-sm">
              {error}
            </Alert>
          )}
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" size="sm" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button size="sm" disabled={!canConfirm} onClick={submit}>
            {change.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {label}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
