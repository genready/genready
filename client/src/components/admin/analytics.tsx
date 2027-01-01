import { useState, type JSX, type ReactNode } from 'react';
import { useIsFetching } from '@tanstack/react-query';
import { Link, useLocation, useSearch } from 'wouter';
import { analyticsPath, analyticsTabs, type AnalyticsTabId } from '@/lib/admin-nav';
import { DEFAULT, periodFrom, withPeriod, type Period } from '@/lib/analytics-period';
import { AccountsAndScans } from './accounts-and-scans';
import { ActivationCard } from './activation-card';
import { ClientErrorsCard } from './client-errors-card';
import { FeaturesCard } from './features-card';
import { FunnelCard } from './funnel-card';
import { McpToolsCard } from './mcp-tools-card';
import { PeriodPicker } from './period-picker';
import { PlanDistributionCard } from './plan-distribution-card';
import { PlansCard } from './plans-card';
import { PowerUsersCard } from './power-users-card';
import { ReturnCard } from './return-card';
import { SourcesCards } from './sources-cards';
import type { Who } from './traffic-switch';

const tabClass =
  '-mb-px inline-flex h-11 items-center whitespace-nowrap rounded-t-lg border-b-2 border-transparent px-3 text-sm font-medium text-slate-600 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-[current=page]:border-primary aria-[current=page]:font-semibold aria-[current=page]:text-link';

/** The address has the period, so it stays from tab to tab and in a link. */
const tabAddress = (tab: AnalyticsTabId, period: Period) =>
  period === DEFAULT ? analyticsPath(tab) : withPeriod(analyticsPath(tab), period);

function TabRow({ open, period }: { open: AnalyticsTabId; period: Period }) {
  return (
    <nav aria-label="Analytics" className="flex flex-wrap gap-x-1 border-b border-slate-200">
      {analyticsTabs().map(({ id, label }) => (
        <Link
          key={id}
          href={tabAddress(id, period)}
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
  const [, navigate] = useLocation();
  const period = periodFrom(useSearch());
  const isLoading =
    useIsFetching({
      predicate: ({ queryKey }) => String(queryKey[0]).startsWith('/api/admin/analytics/'),
    }) > 0;
  const choice = { who, onWhoChange: setWho, period };
  const contents: Record<AnalyticsTabId, ReactNode> = {
    accounts: <AccountsAndScans {...choice} />,
    visitors: (
      <>
        <FunnelCard period={period} />
        <SourcesCards period={period} />
      </>
    ),
    activation: (
      <>
        <ActivationCard period={period} />
        <ReturnCard period={period} />
        <PowerUsersCard {...choice} />
      </>
    ),
    features: (
      <>
        <FeaturesCard period={period} />
        <McpToolsCard period={period} />
      </>
    ),
    plans: (
      <>
        <PlansCard period={period} />
        <PlanDistributionCard {...choice} />
      </>
    ),
    errors: <ClientErrorsCard period={period} />,
  };
  return (
    <div className="space-y-6">
      <TabRow open={tab} period={period} />
      <PeriodPicker
        period={period}
        onChange={(next) => navigate(tabAddress(tab, next), { replace: true })}
      />
      <h2 className="sr-only">{analyticsTabs().find(({ id }) => id === tab)?.label}</h2>
      <div
        className={`space-y-6 transition-opacity ${isLoading ? 'opacity-60' : ''}`}
        aria-busy={isLoading}
      >
        {contents[tab]}
      </div>
    </div>
  );
}
