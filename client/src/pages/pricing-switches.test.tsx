// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PLANS, TRIAL_DAYS } from '@shared/plans';
import {
  buttonByName,
  cleanup,
  click,
  pageText,
  render,
} from '@/components/search-console/test-utils';
import { ApiError } from '@/lib/queryClient';
import Pricing from './pricing';

const state = vi.hoisted(() => ({
  user: null as { plan: string; trialUsed?: boolean } | null,
  openCheckout: vi.fn(),
  openPortal: vi.fn(),
}));

vi.mock('@/components/header', () => ({ Header: () => null }));
vi.mock('@/components/footer', () => ({ Footer: () => null }));
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));
vi.mock('@/lib/seo', () => ({ setPageSEO: vi.fn() }));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => ({ user: state.user }) }));
vi.mock('@/hooks/use-embedded-checkout', () => ({
  useEmbeddedCheckout: () => ({ openCheckout: state.openCheckout, loading: null }),
}));
vi.mock('@/hooks/use-billing-portal', () => ({
  useBillingPortal: () => ({ openPortal: state.openPortal, isLoading: false }),
}));

const cardEl = (family: string) =>
  document.querySelector<HTMLElement>(`[data-testid="plan-card-${family}"]`)!;
const cardText = (family: string) => (cardEl(family).textContent ?? '').replace(/\s+/g, ' ');
const inCard = (family: string, name: string | RegExp) =>
  [...cardEl(family).querySelectorAll('button')].find((b) =>
    typeof name === 'string' ? b.textContent?.trim() === name : name.test(b.textContent ?? ''),
  );
const ANNUAL = 'Annual, 2 months free';
const trial = `Start ${TRIAL_DAYS}-day free trial`;

beforeEach(() => {
  state.user = null;
  window.history.replaceState({}, '', '/pricing');
});
afterEach(cleanup);

describe('Pricing switches', () => {
  it('starts monthly, with Pro 3 sites and Agency 10 sites', async () => {
    await render(<Pricing />);
    expect(cardText('pro')).toContain(`$${PLANS.pro3.monthlyPrice}`);
    expect(cardText('agency')).toContain(`$${PLANS.agency10.monthlyPrice}`);
    expect(buttonByName('Monthly')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('shows the yearly price when the page switches to annual (pro3: $490)', async () => {
    await render(<Pricing />);
    await click(buttonByName(ANNUAL));
    expect(cardText('pro')).toContain(`$${PLANS.pro3.annualPrice}`);
    expect(cardText('pro')).toContain('$490');
    expect(cardText('agency')).toContain('$1,990');
    expect(cardText('pro')).toContain('per year');
  });

  it('follows the size switch, monthly and annual', async () => {
    await render(<Pricing />);
    await click(inCard('pro', '5 sites'));
    expect(cardText('pro')).toContain('$79');
    await click(buttonByName(ANNUAL));
    expect(cardText('pro')).toContain('$790');
    await click(inCard('agency', '50 sites'));
    expect(cardText('agency')).toContain('$7,990');
  });

  // 290 / 12 = 24.1666...: a whole-dollar round would say $24 and under-state the yearly price.
  it('shows the monthly equivalent with cents, not a rounded dollar', async () => {
    await render(<Pricing />);
    await click(buttonByName(ANNUAL));
    await click(inCard('pro', '1 site'));
    expect(cardText('pro')).toContain('$290');
    expect(cardText('pro')).toContain('$24.17 a month');
    expect(cardText('pro')).not.toMatch(/\$24 a month/);
    await click(inCard('pro', '3 sites'));
    expect(cardText('pro')).toContain('$40.83 a month');
  });

  it('keeps the size switch pressed state for assistive tech', async () => {
    await render(<Pricing />);
    expect(inCard('pro', '3 sites')?.getAttribute('aria-pressed')).toBe('true');
    await click(inCard('pro', '1 site'));
    expect(inCard('pro', '1 site')?.getAttribute('aria-pressed')).toBe('true');
    expect(inCard('pro', '3 sites')?.getAttribute('aria-pressed')).toBe('false');
  });

  it('shows the seat count of each Agency size', async () => {
    await render(<Pricing />);
    for (const [size, plan] of [
      ['10 sites', PLANS.agency10],
      ['25 sites', PLANS.agency25],
      ['50 sites', PLANS.agency50],
    ] as const) {
      await click(inCard('agency', size));
      expect(cardText('agency')).toContain(
        `${plan.seats} seats: you and ${plan.seats - 1} colleagues`,
      );
    }
  });

  it('never says Studio', async () => {
    await render(<Pricing />);
    expect(pageText()).not.toContain('Studio');
  });
});

describe('Pricing checkout', () => {
  it('sends the chosen plan and interval for a signed-in user (agency25, year)', async () => {
    state.user = { plan: 'free' };
    await render(<Pricing />);
    await click(buttonByName(ANNUAL));
    await click(inCard('agency', '25 sites'));
    await click(inCard('agency', trial));
    expect(state.openCheckout).toHaveBeenCalledWith('agency25', 'year');
  });

  it('sends month by default', async () => {
    state.user = { plan: 'free' };
    await render(<Pricing />);
    await click(inCard('pro', trial));
    expect(state.openCheckout).toHaveBeenCalledWith('pro3', 'month');
  });

  it('starts checkout after sign-in from /pricing?plan=...&interval=year, once', async () => {
    window.history.replaceState({}, '', '/pricing?plan=agency25&interval=year');
    state.user = { plan: 'free' };
    await render(<Pricing />);
    expect(state.openCheckout).toHaveBeenCalledTimes(1);
    expect(state.openCheckout).toHaveBeenCalledWith('agency25', 'year');
    expect(window.location.search).toBe('');
  });

  it('preselects the interval and size from the link', async () => {
    window.history.replaceState({}, '', '/pricing?plan=pro5&interval=year');
    await render(<Pricing />);
    expect(buttonByName(ANNUAL)?.getAttribute('aria-pressed')).toBe('true');
    expect(inCard('pro', '5 sites')?.getAttribute('aria-pressed')).toBe('true');
    expect(cardText('pro')).toContain('$790');
  });

  it('ignores a plan link for a legacy or free plan', async () => {
    window.history.replaceState({}, '', '/pricing?plan=agency&interval=year');
    state.user = { plan: 'free' };
    await render(<Pricing />);
    expect(state.openCheckout).not.toHaveBeenCalled();
  });
});

describe('Pricing for an account that used its trial', () => {
  it('shows a plain Start button and the billed-today line, not the trial', async () => {
    state.user = { plan: 'free', trialUsed: true };
    await render(<Pricing />);
    expect(inCard('pro', 'Start Pro 3 sites')).toBeTruthy();
    expect(inCard('agency', 'Start Agency 10 sites')).toBeTruthy();
    expect(pageText()).not.toContain(trial);
    expect(cardText('pro')).toContain('Billed today. Cancel anytime on the billing page.');
    expect(cardText('pro')).not.toContain('The first charge is on day');
  });

  it('follows the size switch in the button name', async () => {
    state.user = { plan: 'free', trialUsed: true };
    await render(<Pricing />);
    await click(inCard('pro', '5 sites'));
    expect(inCard('pro', 'Start Pro 5 sites')).toBeTruthy();
  });

  it('still starts checkout from the plain button', async () => {
    state.user = { plan: 'free', trialUsed: true };
    await render(<Pricing />);
    await click(inCard('pro', 'Start Pro 3 sites'));
    expect(state.openCheckout).toHaveBeenCalledWith('pro3', 'month');
  });

  it('keeps the trial button for a signed-in account with no trial yet', async () => {
    state.user = { plan: 'free', trialUsed: false };
    await render(<Pricing />);
    expect(inCard('pro', trial)).toBeTruthy();
  });
});

describe('Pricing when checkout answers 409', () => {
  it('sends the customer to the billing page, not the portal', async () => {
    state.user = { plan: 'free' };
    state.openCheckout.mockRejectedValueOnce(
      new ApiError(409, {}, 'You already have a subscription.'),
    );
    await render(<Pricing />);
    await click(inCard('pro', trial));
    expect(state.openPortal).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/profile/billing');
  });
});

describe('Pricing for a paid subscriber', () => {
  it('replaces checkout with a Change plan link to the billing page', async () => {
    state.user = { plan: 'pro5' };
    await render(<Pricing />);
    const links = [...document.querySelectorAll<HTMLAnchorElement>('a')].filter(
      (a) => a.textContent?.trim() === 'Change plan',
    );
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) expect(link.getAttribute('href')).toBe('/profile/billing');
    expect(pageText()).not.toContain(trial);
  });

  it('never starts checkout from a plan link', async () => {
    window.history.replaceState({}, '', '/pricing?plan=agency25&interval=year');
    state.user = { plan: 'pro5' };
    await render(<Pricing />);
    expect(state.openCheckout).not.toHaveBeenCalled();
  });

  it('keeps a legacy subscriber off checkout too', async () => {
    state.user = { plan: 'agency' };
    await render(<Pricing />);
    expect(pageText()).not.toContain(trial);
  });
});
