import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Loader2, BarChart3, Zap, Calendar, Gift, ArrowUpRight } from "lucide-react";
import { PLANS, type PlanName } from "@shared/plans";
import { Link } from "wouter";

interface UsageData {
  used: number;
  limit: number | null;
  remaining: number | null;
  isUnlimited: boolean;
  plan: string;
  subscriptionPlan?: string;
  periodStart: string;
  periodEnd: string;
  bonusCredits: number;
  apiCredits?: {
    used: number;
    limit: number | null;
    remaining: number | null;
    isUnlimited: boolean;
  };
}

export default function ProfileDashboard() {
  const { user } = useAuth();

  const { data: usage, isLoading } = useQuery<UsageData>({
    queryKey: ["/api/usage"],
    staleTime: 30_000,
  });

  // Use the subscription plan (not IP-whitelisted effective plan) for display
  const planKey = ((usage?.subscriptionPlan || user?.plan) as PlanName) || "free";
  const planConfig = PLANS[planKey] || PLANS.free;
  const isPaid = planKey !== "free";

  // Show limits from the subscription plan, not the effective (IP-whitelisted) plan
  const subReportLimit = planConfig.reportsPerMonth;
  const subApiLimit = planConfig.apiCreditsPerMonth;
  const subReportsUnlimited = subReportLimit === null;
  const subApiUnlimited = subApiLimit === null;

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
      </div>
    );
  }

  const reportPercent = usage && !subReportsUnlimited && subReportLimit
    ? Math.min(100, Math.round((usage.used / subReportLimit) * 100))
    : 0;

  const apiCredits = usage?.apiCredits;
  const apiPercent = apiCredits && !subApiUnlimited && subApiLimit
    ? Math.min(100, Math.round((apiCredits.used / subApiLimit) * 100))
    : 0;

  return (
    <div className="space-y-6">
      {/* Plan overview */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <CardTitle className="text-lg">Current Plan</CardTitle>
            <Badge variant={isPaid ? "default" : "secondary"}>
              {planConfig.label}
            </Badge>
          </div>
          <CardDescription>{planConfig.description}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex gap-3">
            {isPaid ? (
              <Button
                variant="outline"
                size="sm"
                onClick={async () => {
                  try {
                    const res = await fetch("/api/polar/portal", { credentials: "include" });
                    const data = await res.json();
                    if (data.portalUrl) window.location.href = data.portalUrl;
                    else alert(data.error || "Could not open billing portal");
                  } catch {
                    alert("Failed to open billing portal");
                  }
                }}
              >
                <ArrowUpRight className="mr-2 h-4 w-4" />
                Manage Subscription
              </Button>
            ) : (
              <Link href="/pricing">
                <Button size="sm">
                  <ArrowUpRight className="mr-2 h-4 w-4" />
                  Upgrade Plan
                </Button>
              </Link>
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
                Reports This Month
              </div>
            </CardHeader>
            <CardContent>
              {subReportsUnlimited ? (
                <div>
                  <p className="text-2xl font-bold">{usage.used}</p>
                  <p className="text-sm text-slate-500">Unlimited</p>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-baseline justify-between">
                    <p className="text-2xl font-bold">{usage.used}</p>
                    <p className="text-sm text-slate-500">/ {subReportLimit}</p>
                  </div>
                  <Progress value={reportPercent} className="h-2" />
                  <p className="text-xs text-slate-500">
                    {Math.max(0, (subReportLimit ?? 0) - usage.used)} remaining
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
              {subApiUnlimited ? (
                <div>
                  <p className="text-2xl font-bold">{apiCredits?.used ?? 0}</p>
                  <p className="text-sm text-slate-500">Unlimited</p>
                </div>
              ) : apiCredits ? (
                <div className="space-y-2">
                  <div className="flex items-baseline justify-between">
                    <p className="text-2xl font-bold">{apiCredits.used}</p>
                    <p className="text-sm text-slate-500">/ {subApiLimit}</p>
                  </div>
                  <Progress value={apiPercent} className="h-2" />
                  <p className="text-xs text-slate-500">
                    {Math.max(0, (subApiLimit ?? 0) - apiCredits.used)} remaining
                  </p>
                </div>
              ) : (
                <p className="text-sm text-slate-500">No API usage data</p>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Period & Bonus */}
      {usage && (
        <Card>
          <CardContent className="pt-6">
            <div className="flex flex-wrap gap-6">
              <div className="flex items-center gap-2 text-sm text-slate-600">
                <Calendar className="h-4 w-4" />
                <span>
                  Period: {usage.periodStart} — {usage.periodEnd}
                </span>
              </div>
              {usage.bonusCredits > 0 && (
                <div className="flex items-center gap-2 text-sm text-emerald-600">
                  <Gift className="h-4 w-4" />
                  <span>{usage.bonusCredits} bonus credits</span>
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
