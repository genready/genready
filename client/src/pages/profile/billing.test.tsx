import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Router } from 'wouter';
import ProfileBilling from './billing';

let plan = 'agency';
let queryData: unknown = undefined;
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
  useQuery: () => ({ data: queryData, isLoading: false }),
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

// A plan change happens on this page (the Change plan dialog), which asks which
// sites to keep. The card below is only for an account with no readable subscription.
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

  it('never sends the customer to the billing portal to change plan', () => {
    for (const p of ['agency', 'pro']) {
      const html = render(p);
      expect(html).not.toMatch(/billing\s+portal/i);
      expect(html).not.toContain('choose Change plan');
    }
  });

  it('hides the card when a billing problem is reported', () => {
    queryData = {
      subscription: null,
      siteLimit: 20,
      sites: { active: 1, paused: 0 },
      billingIssue: 'POLAR_FAILED',
    };
    try {
      const html = render('agency');
      expect(html).not.toContain('Upgrade to');
      expect(html).not.toContain('Need more sites?');
    } finally {
      queryData = undefined;
    }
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
