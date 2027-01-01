import { useState, type JSX, type ReactNode } from 'react';
import { Link } from 'wouter';
import { analyticsPath, analyticsTabs, type AnalyticsTabId } from '@/lib/admin-nav';
import { AccountsAndScans } from './accounts-and-scans';
import { ClientErrorsCard } from './client-errors-card';
import { CohortsCard } from './cohorts-card';
import { FeaturesCard } from './features-card';
import { FunnelCard } from './funnel-card';
import { McpToolsCard } from './mcp-tools-card';
import { PlanDistributionCard } from './plan-distribution-card';
import { PlansCard } from './plans-card';
import { PowerUsersCard } from './power-users-card';
import type { Who } from './traffic-switch';

const tabClass =
  '-mb-px inline-flex h-11 items-center whitespace-nowrap rounded-t-lg border-b-2 border-transparent px-3 text-sm font-medium text-slate-600 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-[current=page]:border-primary aria-[current=page]:font-semibold aria-[current=page]:text-link';

function TabRow({ open }: { open: AnalyticsTabId }) {
  return (
    <nav aria-label="Analytics" className="flex flex-wrap gap-x-1 border-b border-slate-200">
      {analyticsTabs().map(({ id, label }) => (
        <Link
          key={id}
          href={analyticsPath(id)}
          data-button=""
          aria-current={id === open ? 'page' : undefined}
          className={tabClass}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}

/** The analytics of the admin panel, one subject in each tab. Only the open tab loads its numbers. */
export function Analytics({ tab }: { tab: AnalyticsTabId }): JSX.Element {
  // Here and not in a tab: the choice stays when the person opens another tab.
  const [who, setWho] = useState<Who>('people');
  const choice = { who, onWhoChange: setWho };
  const contents: Record<AnalyticsTabId, ReactNode> = {
    accounts: <AccountsAndScans {...choice} />,
    visitors: <FunnelCard />,
    activation: (
      <>
        <CohortsCard />
        <PowerUsersCard {...choice} />
      </>
    ),
    features: (
      <>
        <FeaturesCard />
        <McpToolsCard />
      </>
    ),
    plans: (
      <>
        <PlansCard />
        <PlanDistributionCard {...choice} />
      </>
    ),
    errors: <ClientErrorsCard />,
  };
  return (
    <div className="space-y-6">
      <TabRow open={tab} />
      <h2 className="sr-only">{analyticsTabs().find(({ id }) => id === tab)?.label}</h2>
      {contents[tab]}
    </div>
  );
}
