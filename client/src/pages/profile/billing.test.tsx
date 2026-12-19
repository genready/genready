import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Router } from 'wouter';
import ProfileBilling from './billing';

let plan = 'agency';
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => ({ user: { plan, role: 'user' } }) }));
vi.mock('@/hooks/use-billing-portal', () => ({
  useBillingPortal: () => ({
    openPortal: () => {},
    isLoading: false,
    noSubscription: false,
    closeNoSubscriptionDialog: () => {},
  }),
}));
vi.mock('@tanstack/react-query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-query')>()),
  useQueryClient: () => ({}),
  useQuery: () => ({ data: undefined, isLoading: false }),
}));
vi.mock('@/lib/planSync', () => ({ syncPlanWithPolar: vi.fn(), refreshPlanQueries: vi.fn() }));

function render(p: string): string {
  plan = p;
  return renderToString(
    <Router ssrPath="/profile/billing">
      <ProfileBilling />
    </Router>,
  ).replace(/<!-- -->/g, '');
}

// A plan change goes through the Polar portal ("Change plan"). Before this,
// the billing page only said "Manage Subscription", so an upgrade was hidden.
describe('Billing page upgrade button', () => {
  beforeEach(() => {
    plan = 'agency';
  });

  it('offers legacy Agency customers the next size with its sites and price', () => {
    const html = render('agency');
    expect(html).toContain('Upgrade to Agency 25 sites');
    expect(html).toContain('Agency 25 sites costs $449/mo');
  });

  it('offers legacy Pro customers the next size', () => {
    const html = render('pro');
    expect(html).toContain('Upgrade to Pro 5 sites');
    expect(html).toContain('Pro 5 sites costs $79/mo');
  });

  it('says where to change the plan in the portal', () => {
    expect(render('agency')).toContain('Change plan');
  });

  it('shows no upgrade on the biggest plan', () => {
    expect(render('agency50')).not.toContain('Upgrade to');
  });

  it('keeps View Plans for a free account', () => {
    const html = render('free');
    expect(html).toContain('View Plans');
    expect(html).not.toContain('Upgrade to');
  });
});

describe('Billing page portal button', () => {
  it('labels the portal button for what it still does', () => {
    const html = render('pro5');
    expect(html).toContain('Card, invoices and cancel');
    expect(html).not.toContain('Manage Subscription');
  });
});
