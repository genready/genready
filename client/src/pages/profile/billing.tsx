import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/hooks/use-auth';
import { useBillingPortal } from '@/hooks/use-billing-portal';
import { syncPlanWithPolar } from '@/lib/planSync';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { NoSubscriptionDialog } from '@/components/no-subscription-dialog';
import { CreditCard, ExternalLink, Loader2 } from 'lucide-react';
import { PLANS, type PlanName } from '@shared/plans';
import { Link } from 'wouter';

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
        void queryClient.invalidateQueries({ queryKey: ['/api/auth/user'] });
      }
    });
  }, [user, queryClient]);

  const planKey = (user?.plan as PlanName) || 'free';
  const planConfig = PLANS[planKey] || PLANS.free;
  const isPaid = planKey !== 'free';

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
              <p className="font-medium text-slate-900">{planConfig.label} Plan</p>
              <p className="text-sm text-slate-500">{planConfig.description}</p>
            </div>
          </div>
          <Badge variant={isPaid ? 'default' : 'secondary'}>
            {isPaid && planConfig.monthlyPrice != null ? `$${planConfig.monthlyPrice}/mo` : 'Free'}
          </Badge>
        </div>

        <div className="flex gap-3">
          {isPaid ? (
            <Button variant="outline" size="sm" onClick={openPortal} disabled={portalLoading}>
              {portalLoading ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <ExternalLink className="mr-2 h-4 w-4" />
              )}
              Manage Subscription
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
