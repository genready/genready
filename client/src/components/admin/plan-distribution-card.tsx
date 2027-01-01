import type { JSX } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { PLANS, getPlanLabel, type PlanName } from '@shared/plans';
import type { Period } from '@/lib/analytics-period';
import { BarList } from './bar-list';
import { TrafficSwitch, type WhoChoice } from './traffic-switch';
import { useOverview } from './use-overview';

/** Name of a bar: sizes of a family share a label, so add the site count. */
function planChartName(plan: string): string {
  const config = PLANS[plan as PlanName];
  if (!config || config.family === 'free' || config.monitoredDomains === null) {
    return getPlanLabel(plan);
  }
  return `${config.label} ${config.monitoredDomains}${config.sold ? '' : ' (legacy)'}`;
}

/** How many accounts each plan has. For the cloud only. */
export function PlanDistributionCard({
  who,
  onWhoChange,
  period,
}: WhoChoice & { period: Period }): JSX.Element {
  const { data } = useOverview(who, period);
  const rows = Object.entries(data?.planDistribution ?? {})
    .filter(([, value]) => value > 0)
    .map(([plan, value]) => ({ id: plan, label: planChartName(plan), value }));
  return (
    <Card>
      <CardHeader className="space-y-3">
        <CardTitle>Plan Distribution</CardTitle>
        <CardDescription>All accounts now. The period changes nothing here.</CardDescription>
        <TrafficSwitch who={who} onChange={onWhoChange} />
      </CardHeader>
      <CardContent>
        <BarList label="Accounts of each plan" rows={rows} />
      </CardContent>
    </Card>
  );
}
