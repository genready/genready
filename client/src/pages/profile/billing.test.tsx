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
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({}) }));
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

  it('offers Studio customers the Agency plan with its sites and price', () => {
    const html = render('agency');
    expect(html).toContain('Upgrade to Agency');
    expect(html).toContain('50 client sites for $299/mo');
  });

  it('offers Pro customers the Studio plan', () => {
    const html = render('pro');
    expect(html).toContain('Upgrade to Studio');
    expect(html).toContain('20 client sites for $149/mo');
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
