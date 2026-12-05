import { describe, it, expect, vi } from 'vitest';
import type { ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { Router, Route } from 'wouter';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { DashboardOverview } from './dashboard-overview';
import { DomainUpgradePrompt } from './domain-upgrade-prompt';

vi.mock('@/hooks/use-usage', () => ({
  useUsage: () => ({
    data: {
      plan: 'free',
      scansToday: 0,
      dailyCap: 3,
      fullReportGrants: { cap: 0, usedThisMonth: 0 },
    },
  }),
}));
vi.mock('@/hooks/use-domains', () => ({ useDomainsList: () => ({ data: { domains: [] } }) }));
vi.mock('@/components/url-input-form', () => ({ UrlInputForm: () => null }));
vi.mock('@/components/add-domain-modal', () => ({ AddDomainModal: () => null }));
// Radix portals render nothing on the server; flatten the dialog so the
// prompt's links show up in the markup.
vi.mock('@/components/ui/dialog', () => {
  const Pass = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Dialog: Pass,
    DialogContent: Pass,
    DialogHeader: Pass,
    DialogTitle: Pass,
    DialogDescription: Pass,
  };
});

// Both components render inside the `/dashboard` nested router, where a plain
// `/pricing` href resolves to `/dashboard/pricing` - a path the dashboard's
// inner Switch doesn't match, so clicking Upgrade did nothing.
function renderInDashboardNest(node: ReactNode): string {
  return renderToString(
    <QueryClientProvider client={new QueryClient()}>
      <Router ssrPath="/dashboard">
        <Route path="/dashboard" nest>
          {node}
        </Route>
      </Router>
    </QueryClientProvider>,
  );
}

function hrefsOf(html: string): string[] {
  return [...html.matchAll(/<a [^>]*href="([^"]*)"/g)].map((m) => m[1]);
}

describe('upgrade links inside the /dashboard nest', () => {
  it('points the plan strip Upgrade link at the top-level pricing page', () => {
    const hrefs = hrefsOf(renderInDashboardNest(<DashboardOverview />));
    expect(hrefs).toContain('/pricing');
    expect(hrefs).not.toContain('/dashboard/pricing');
  });

  it('points the domain upgrade prompt at the top-level pricing page', () => {
    const hrefs = hrefsOf(
      renderInDashboardNest(<DomainUpgradePrompt open onOpenChange={() => {}} />),
    );
    expect(hrefs).toEqual(['/pricing']);
  });

  it('words the prompt for the plan and drops the pricing link on the top plan', () => {
    const text = (plan?: string) =>
      renderToString(
        <Router ssrPath="/dashboard">
          <DomainUpgradePrompt open onOpenChange={() => {}} plan={plan} />
        </Router>,
      );
    expect(text('free')).toContain('Your Free plan includes 1 site.');
    expect(text(undefined)).toContain('Your Free plan includes 1 site.');
    const pro = text('pro');
    expect(pro).toContain('Your Pro plan includes 3 sites.');
    expect(hrefsOf(pro)).toEqual(['/pricing']);
    const agency = text('agency');
    expect(agency).toContain('Your Agency plan includes 20 sites.');
    expect(hrefsOf(agency)).toEqual(['/pricing']);
    const top = text('agency50');
    expect(top).toContain('Your Agency 50 plan includes 50 sites.');
    expect(top).toContain('kris@genready.ai');
    expect(top).not.toContain('upgrade');
    expect(hrefsOf(top)).toEqual([]);
  });

  // The sidebar also mounts the prompt on the top-level /report/:jobId route,
  // outside any nest; the `~` escape must still land on /pricing there.
  it('keeps the domain upgrade prompt on /pricing outside the nest', () => {
    const html = renderToString(
      <Router ssrPath="/report/abc">
        <DomainUpgradePrompt open onOpenChange={() => {}} />
      </Router>,
    );
    expect(hrefsOf(html)).toEqual(['/pricing']);
  });
});
