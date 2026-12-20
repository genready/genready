import { useEffect, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/hooks/use-auth';
import { useBillingPortal } from '@/hooks/use-billing-portal';
import { syncPlanWithPolar, refreshPlanQueries } from '@/lib/planSync';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { NoSubscriptionDialog } from '@/components/no-subscription-dialog';
import { Alert } from '@/components/ui/alert';
import { ChangePlanDialog } from '@/components/billing/change-plan-dialog';
import { PendingChange } from '@/components/billing/pending-change';
import { useDomainsList } from '@/hooks/use-domains';
import {
  SUBSCRIPTION_KEY,
  billingApi,
  formatBillingDate,
  type BillingIssue,
} from '@/lib/api-billing';
import { ArrowUpRight, CreditCard, ExternalLink, Loader2 } from 'lucide-react';
import { formatMoney } from '@/lib/currency';
import { PLANS, nextPlanUp, planDisplayName, type PlanName } from '@shared/plans';
import { Link } from 'wouter';

const BILLING_ISSUE_TEXT: Record<BillingIssue, string> = {
  POLAR_FAILED: 'We could not reach the billing service. Try again later.',
  MANY_SUBSCRIPTIONS:
    'Your account has more than one subscription. Contact support to change your plan.',
};

export default function ProfileBilling() {
  const { user } = useAuth();
  const {
    openPortal,
    isLoading: portalLoading,
    noSubscription,
    closeNoSubscriptionDialog,
  } = useBillingPortal();
  const queryClient = useQueryClient();
  const syncedRef = useRef(false);

  // This page is where someone looks when they think their plan is wrong, so
  // it is the right place to check Polar rather than trusting the local record.
  // Once per mount: a missed webhook gets corrected the moment they look.
  useEffect(() => {
    if (syncedRef.current || !user) return;
    syncedRef.current = true;

    void syncPlanWithPolar().then((result) => {
      if (result?.changed) {
        void refreshPlanQueries(queryClient);
      }
    });
  }, [user, queryClient]);

  const planKey = (user?.plan as PlanName) || 'free';
  const planConfig = PLANS[planKey] || PLANS.free;
  const isPaid = planKey !== 'free';
  // The plan change happens here (ChangePlanDialog). Free accounts buy on /pricing.
  const { data: billing, isLoading: billingLoading } = useQuery({
    queryKey: SUBSCRIPTION_KEY,
    queryFn: billingApi.subscription,
    enabled: !!user && isPaid,
  });
  const subscription = billing?.subscription ?? null;
  const billingIssue = billing?.billingIssue;
  const { data: domainData } = useDomainsList(!!subscription);
  // With a subscription, the Change plan dialog is the way to change plan: it asks which
  // sites to keep. The card below is for a paid account whose subscription we could not read.
  const upgradeKey = isPaid ? nextPlanUp(planKey) : null;
  const upgrade = upgradeKey ? PLANS[upgradeKey] : null;
  // A sized plan reads "Pro 5 sites" with the price of its billing interval.
  const planName = subscription ? planDisplayName(subscription.plan) : planConfig.label;
  const subscribedConfig = subscription ? PLANS[subscription.plan] : null;
  const price = subscription
    ? subscription.interval === 'year'
      ? subscribedConfig?.annualPrice != null
        ? `${formatMoney(subscribedConfig.annualPrice, 'USD')}/yr`
        : null
      : subscribedConfig?.monthlyPrice != null
        ? `${formatMoney(subscribedConfig.monthlyPrice, 'USD')}/mo`
        : null
    : planConfig.monthlyPrice != null
      ? `${formatMoney(planConfig.monthlyPrice, 'USD')}/mo`
      : null;

  return (
    <Card>
      <NoSubscriptionDialog open={noSubscription} onOpenChange={closeNoSubscriptionDialog} />

      <CardHeader>
        <CardTitle>Subscription & Billing</CardTitle>
        <CardDescription>Your current plan and billing management</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center justify-between p-4 bg-slate-50 rounded-lg">
          <div className="flex items-center gap-3">
            <CreditCard className="h-5 w-5 text-slate-600" />
            <div>
              <p className="font-medium text-slate-900">{planName} plan</p>
              <p className="text-sm text-slate-500">{planConfig.description}</p>
            </div>
          </div>
          <Badge variant={isPaid ? 'default' : 'secondary'}>
            {isPaid && price ? price : 'Free'}
          </Badge>
        </div>

        {upgrade && !subscription && !billingLoading && !billingIssue && (
          <div className="flex flex-col gap-3 rounded-lg border border-slate-200 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="font-medium text-slate-900">Need more sites?</p>
              <p className="text-sm text-slate-500">
                {planDisplayName(upgradeKey)} costs {formatMoney(upgrade.monthlyPrice ?? 0, 'USD')}
                /mo.
              </p>
            </div>
            <Button
              size="sm"
              onClick={openPortal}
              disabled={portalLoading}
              data-testid="button-upgrade-plan"
            >
              <ArrowUpRight className="mr-2 h-4 w-4" />
              Upgrade to {planDisplayName(upgradeKey)}
            </Button>
          </div>
        )}

        {billingIssue && (
          <Alert variant="warning" className="text-sm">
            {BILLING_ISSUE_TEXT[billingIssue]}
          </Alert>
        )}

        {subscription?.cancelAtPeriodEnd && (
          <p className="text-sm text-slate-900" data-testid="text-plan-ends">
            Your plan ends on {formatBillingDate(subscription.currentPeriodEnd)}.
          </p>
        )}

        {subscription?.pendingChange && (
          <PendingChange
            pendingChange={subscription.pendingChange}
            current={{ plan: subscription.plan, interval: subscription.interval }}
          />
        )}

        <div className="flex flex-wrap gap-3">
          {subscription && !subscription.cancelAtPeriodEnd && domainData && (
            <ChangePlanDialog subscription={subscription} sites={domainData.domains} />
          )}
          {isPaid ? (
            <Button variant="outline" size="sm" onClick={openPortal} disabled={portalLoading}>
              {portalLoading ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <ExternalLink className="mr-2 h-4 w-4" />
              )}
              Card, invoices and cancel
            </Button>
          ) : (
            <Button variant="outline" size="sm" asChild>
              <Link href="/pricing">
                <ExternalLink className="mr-2 h-4 w-4" />
                View Plans
              </Link>
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
