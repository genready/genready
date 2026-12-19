import { describe, expect, it } from 'vitest';
import { checkoutIntentFromSearch, pricingLoginPath } from './pricing-links';

describe('pricingLoginPath', () => {
  it('carries the plan and the interval through sign-in', () => {
    const path = pricingLoginPath('agency25', 'year');
    const url = new URL(path, 'https://genready.ai');
    expect(url.pathname).toBe('/auth/login');
    expect(url.searchParams.get('plan')).toBe('agency25');
    expect(url.searchParams.get('returnTo')).toBe('/pricing?interval=year');
  });

  it('lands back on a pricing URL that the page reads', () => {
    const returnTo = new URL(
      pricingLoginPath('pro3', 'month'),
      'https://genready.ai',
    ).searchParams.get('returnTo');
    expect(
      checkoutIntentFromSearch(`${returnTo!.slice(returnTo!.indexOf('?'))}&plan=pro3`),
    ).toEqual({
      plan: 'pro3',
      interval: 'month',
    });
  });
});

describe('checkoutIntentFromSearch', () => {
  it('reads a sold plan and the interval', () => {
    expect(checkoutIntentFromSearch('?plan=pro5&interval=year')).toEqual({
      plan: 'pro5',
      interval: 'year',
    });
  });

  it('defaults to monthly when the interval is missing or wrong', () => {
    expect(checkoutIntentFromSearch('?plan=pro5')?.interval).toBe('month');
    expect(checkoutIntentFromSearch('?plan=pro5&interval=weekly')?.interval).toBe('month');
  });

  it('ignores free, legacy and unknown plan names', () => {
    for (const plan of ['free', 'pro', 'agency', 'internal', 'nope']) {
      expect(checkoutIntentFromSearch(`?plan=${plan}&interval=year`)).toBeNull();
    }
  });

  it('returns no plan but keeps the interval when only the interval is set', () => {
    expect(checkoutIntentFromSearch('?interval=year')).toEqual({ plan: null, interval: 'year' });
  });

  it('returns null for a query with nothing to read', () => {
    expect(checkoutIntentFromSearch('')).toBeNull();
    expect(checkoutIntentFromSearch('?checkout=success')).toBeNull();
  });
});
