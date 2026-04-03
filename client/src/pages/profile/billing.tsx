import { useAuth } from "@/hooks/use-auth";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CreditCard, ExternalLink } from "lucide-react";
import { PLANS, type PlanName } from "@shared/plans";
import { Link } from "wouter";

export default function ProfileBilling() {
  const { user } = useAuth();

  const planKey = (user?.plan as PlanName) || "free";
  const planConfig = PLANS[planKey] || PLANS.free;
  const isPaid = planKey !== "free";

  return (
    <Card>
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
          <Badge variant={isPaid ? "default" : "secondary"}>
            {isPaid && planConfig.monthlyPrice != null
              ? `$${planConfig.monthlyPrice}/mo`
              : "Free"}
          </Badge>
        </div>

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
              <ExternalLink className="mr-2 h-4 w-4" />
              Manage Subscription
            </Button>
          ) : (
            <Link href="/pricing">
              <Button variant="outline" size="sm">
                <ExternalLink className="mr-2 h-4 w-4" />
                View Plans
              </Button>
            </Link>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
