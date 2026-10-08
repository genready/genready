import { useAuth } from '@/hooks/use-auth';
import { useBillingPortal } from '@/hooks/use-billing-portal';
import { useUsage } from '@/hooks/use-usage';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { NoSubscriptionDialog } from '@/components/no-subscription-dialog';
import { Loader2, BarChart3, Zap, Calendar, Gift, ArrowUpRight } from 'lucide-react';
import { PLANS, type PlanName } from '@shared/plans';
import { Link } from 'wouter';

export default function ProfileDashboard() {
  const { user } = useAuth();
  const {
    openPortal,
    isLoading: portalLoading,
    noSubscription,
    closeNoSubscriptionDialog,
  } = useBillingPortal();

  const { data: usage, isLoading } = useUsage();

  const planKey = ((usage?.plan || user?.plan) as PlanName) || 'free';
  const planConfig = PLANS[planKey] || PLANS.free;
  const isPaid = planKey !== 'free';

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
      </div>
    );
  }

  const reportPercent =
    usage && usage.dailyCap
      ? Math.min(100, Math.round((usage.scansToday / usage.dailyCap) * 100))
      : 0;

  const apiCredits = usage?.apiCredits;
  const apiPercent =
    apiCredits && !apiCredits.isUnlimited && apiCredits.limit
      ? Math.min(100, Math.round((apiCredits.used / apiCredits.limit) * 100))
      : 0;

  return (
    <div className="space-y-6">
      <NoSubscriptionDialog open={noSubscription} onOpenChange={closeNoSubscriptionDialog} />

      {/* Plan overview */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <CardTitle className="text-lg">Current Plan</CardTitle>
            <Badge variant={isPaid ? 'default' : 'secondary'}>{planConfig.label}</Badge>
          </div>
          <CardDescription>{planConfig.description}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex gap-3">
            {isPaid ? (
              <Button variant="outline" size="sm" onClick={openPortal} disabled={portalLoading}>
                {portalLoading ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <ArrowUpRight className="mr-2 h-4 w-4" />
                )}
                Manage Subscription
              </Button>
            ) : (
              <Button size="sm" asChild>
                <Link href="/pricing">
                  <ArrowUpRight className="mr-2 h-4 w-4" />
                  Upgrade Plan
                </Link>
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Usage stats */}
      {usage && (
        <div className="grid gap-4 sm:grid-cols-2">
          {/* Reports */}
          <Card>
            <CardHeader className="pb-2">
              <div className="flex items-center gap-2 text-sm font-medium text-slate-600">
                <BarChart3 className="h-4 w-4" />
                Scans Today
              </div>
            </CardHeader>
            <CardContent>
              {usage.dailyCap == null ? (
                <div>
                  <p className="text-2xl font-bold">{usage.scansToday}</p>
                  <p className="text-sm text-slate-500">Unlimited</p>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-baseline justify-between">
                    <p className="text-2xl font-bold">{usage.scansToday}</p>
                    <p className="text-sm text-slate-500">/ {usage.dailyCap}</p>
                  </div>
                  <Progress value={reportPercent} className="h-2" aria-label="Scans used today" />
                  <p className="text-xs text-slate-500">
                    {Math.max(0, usage.dailyCap - usage.scansToday)} remaining today
                  </p>
                </div>
              )}
            </CardContent>
          </Card>

          {/* API Credits */}
          <Card>
            <CardHeader className="pb-2">
              <div className="flex items-center gap-2 text-sm font-medium text-slate-600">
                <Zap className="h-4 w-4" />
                API Credits This Month
              </div>
            </CardHeader>
            <CardContent>
              {apiCredits?.isUnlimited ? (
                <div>
                  <p className="text-2xl font-bold">{apiCredits.used}</p>
                  <p className="text-sm text-slate-500">Unlimited</p>
                </div>
              ) : apiCredits ? (
                <div className="space-y-2">
                  <div className="flex items-baseline justify-between">
                    <p className="text-2xl font-bold">{apiCredits.used}</p>
                    <p className="text-sm text-slate-500">/ {apiCredits.limit}</p>
                  </div>
                  <Progress
                    value={apiPercent}
                    className="h-2"
                    aria-label="API credits used this month"
                  />
                  <p className="text-xs text-slate-500">{apiCredits.remaining} remaining</p>
                </div>
              ) : (
                <p className="text-sm text-slate-500">No API usage data</p>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Period & Full Report Grants */}
      {usage && (
        <Card>
          <CardContent className="pt-6">
            <div className="flex flex-wrap gap-6">
              <div className="flex items-center gap-2 text-sm text-slate-600">
                <Calendar className="h-4 w-4" />
                <span>
                  Period: {usage.periodStart} - {usage.periodEnd}
                </span>
              </div>
              {usage.fullReportGrants.cap > 0 && (
                <div className="flex items-center gap-2 text-sm text-emerald-700">
                  <Gift className="h-4 w-4" />
                  <span>
                    {usage.fullReportGrants.usedThisMonth} / {usage.fullReportGrants.cap} free full
                    reports used this month
                  </span>
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
