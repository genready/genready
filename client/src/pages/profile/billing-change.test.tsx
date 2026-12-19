// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Router } from 'wouter';
import {
  buttonByName,
  cleanup,
  click,
  ok,
  pageText,
  render,
  stubFetch,
  type Reply,
  type Routes,
} from '@/components/search-console/test-utils';
import { csrf } from '@/components/ai-visibility/test-fixtures';
import { makeSites, makeSubscription } from '@/components/billing/test-fixtures';
import type { SubscriptionResponse } from '@/lib/api-billing';

let plan = 'pro5';
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => ({ user: { plan, role: 'user' } }) }));
vi.mock('@/hooks/use-billing-portal', () => ({
  useBillingPortal: () => ({
    openPortal: () => {},
    isLoading: false,
    noSubscription: false,
    closeNoSubscriptionDialog: () => {},
  }),
}));

const { default: ProfileBilling } = await import('./billing');

const SUB = '/api/polar/subscription';
const UNDO = '/api/polar/change/undo';

function subscription(over: Partial<SubscriptionResponse> = {}): Reply {
  return {
    body: {
      subscription: makeSubscription(),
      siteLimit: 5,
      sites: { active: 3, paused: 0 },
      ...over,
    },
  };
}

async function show(routes: Routes) {
  plan = 'pro5';
  const mock = stubFetch({
    ...csrf,
    '/api/polar/sync': ok({ plan: 'pro5', changed: false }),
    '/api/domains': { body: { domains: makeSites(3) } },
    ...routes,
  });
  await render(
    <Router>
      <ProfileBilling />
    </Router>,
  );
  return mock;
}

afterEach(cleanup);

describe('Billing page plan change', () => {
  it('offers Change plan once the subscription is known, and keeps the portal button', async () => {
    await show({ [SUB]: subscription() });
    expect(buttonByName('Change plan')).toBeTruthy();
    expect(buttonByName(/Card, invoices and cancel/)).toBeTruthy();
    expect(pageText()).not.toContain('Manage Subscription');
  });

  it('shows no pending line when nothing is scheduled', async () => {
    await show({ [SUB]: subscription() });
    expect(pageText()).not.toContain('Keep my current plan');
  });

  it('shows the scheduled change with its date and a button that undoes it', async () => {
    const pending = {
      plan: 'pro3',
      interval: 'month',
      appliesAt: '2027-01-19T00:00:00.000Z',
    };
    const mock = await show({
      [SUB]: subscription({ subscription: makeSubscription({ pendingChange: pending as never }) }),
      [UNDO]: ok({ pendingChange: null }),
    });
    expect(pageText()).toContain('Changes to Pro 3 sites on 19 January 2027.');
    await click(buttonByName('Keep my current plan'));
    const undone = mock.mock.calls.filter(
      ([url, init]) => String(url) === UNDO && init?.method === 'POST',
    );
    expect(undone).toHaveLength(1);
  });

  it('names the interval on the pending line when only the interval changes', async () => {
    const pending = { plan: 'pro5', interval: 'month', appliesAt: '2027-01-19T00:00:00.000Z' };
    await show({
      [SUB]: subscription({
        subscription: makeSubscription({ interval: 'year', pendingChange: pending as never }),
      }),
    });
    expect(pageText()).toContain('Changes to Pro 5 sites, monthly on 19 January 2027.');
  });

  it('writes 1 site on the pending line, not 1 sites', async () => {
    const pending = { plan: 'pro1', interval: 'month', appliesAt: '2027-01-19T00:00:00.000Z' };
    await show({
      [SUB]: subscription({ subscription: makeSubscription({ pendingChange: pending as never }) }),
    });
    expect(pageText()).toContain('Changes to Pro 1 site on 19 January 2027.');
  });

  it('shows the server message when the undo fails', async () => {
    const pending = { plan: 'pro3', interval: 'month', appliesAt: '2027-01-19T00:00:00.000Z' };
    await show({
      [SUB]: subscription({ subscription: makeSubscription({ pendingChange: pending as never }) }),
      [UNDO]: { status: 502, body: { code: 'POLAR_FAILED', error: 'Nothing changed. Try again.' } },
    });
    await click(buttonByName('Keep my current plan'));
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('Nothing changed.');
  });

  it('replaces the button with an alert when Polar could not be reached', async () => {
    await show({ [SUB]: subscription({ subscription: null, billingIssue: 'POLAR_FAILED' }) });
    expect(buttonByName('Change plan')).toBeUndefined();
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      'We could not reach the billing service. Try again later.',
    );
  });

  it('tells a customer with many subscriptions to contact support', async () => {
    await show({
      [SUB]: subscription({ subscription: null, billingIssue: 'MANY_SUBSCRIPTIONS' }),
    });
    expect(buttonByName('Change plan')).toBeUndefined();
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      'Your account has more than one subscription. Contact support to change your plan.',
    );
  });
});
