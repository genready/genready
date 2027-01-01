import type { JSX } from 'react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PLANS, getPlanLabel, type PlanName } from '@shared/plans';
import { TrafficSwitch, type WhoChoice } from './traffic-switch';
import { useOverview } from './use-overview';

const COLORS = ['#94a3b8', '#60a5fa', '#34d399', '#f59e0b'];

/** Chart slice name: sizes of a family share a label, so add the site count. */
function planChartName(plan: string): string {
  const config = PLANS[plan as PlanName];
  if (!config || config.family === 'free' || config.monitoredDomains === null) {
    return getPlanLabel(plan);
  }
  return `${config.label} ${config.monitoredDomains}${config.sold ? '' : ' (legacy)'}`;
}

/** How many accounts each plan has. For the cloud only. */
export function PlanDistributionCard({ who, onWhoChange }: WhoChoice): JSX.Element {
  const slices = Object.entries(useOverview(who)?.planDistribution ?? {}).map(([plan, value]) => ({
    name: planChartName(plan),
    value,
  }));
  return (
    <Card>
      <CardHeader className="space-y-3">
        <CardTitle>Plan Distribution</CardTitle>
        <TrafficSwitch who={who} onChange={onWhoChange} />
      </CardHeader>
      <CardContent className="h-72">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={slices}
              dataKey="value"
              nameKey="name"
              outerRadius={100}
              label={({ name, value }: { name: string; value: number }) => `${name}: ${value}`}
            >
              {slices.map(({ name }, i) => (
                <Cell key={name} fill={COLORS[i % COLORS.length]} />
              ))}
            </Pie>
            <Tooltip />
          </PieChart>
        </ResponsiveContainer>
      </CardContent>
    </Card>
  );
}
