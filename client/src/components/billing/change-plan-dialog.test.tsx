// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buttonByName,
  cleanup,
  click,
  ok,
  pageText,
  render,
  stubFetch,
  type Reply,
} from '../search-console/test-utils';
import { csrf, sentBodies } from '../ai-visibility/test-fixtures';
import type { SubscriptionView } from '@/lib/api-billing';
const toast = vi.fn();
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));

const { ChangePlanDialog } = await import('./change-plan-dialog');
import { makeSites, makeSubscription } from './test-fixtures';

const CHANGE = '/api/polar/change';
const changed: Reply = ok({});
changed.body = { plan: 'pro3', interval: 'month', effective: 'period_end', appliesAt: null };

async function open(
  subscription: SubscriptionView,
  siteCount: number,
  routes: Record<string, Reply> = {},
) {
  const mock = stubFetch({ ...csrf, [CHANGE]: changed, ...routes });
  await render(<ChangePlanDialog subscription={subscription} sites={makeSites(siteCount)} />);
  await click(buttonByName('Change plan'));
  return mock;
}
const size = (n: number) => buttonByName(new RegExp(`^${n} sites?\\b`));
const confirm = () => buttonByName(/^Change (now|on) /);
const boxes = () => [...document.querySelectorAll<HTMLInputElement>('fieldset input')];

afterEach(() => {
  cleanup();
  toast.mockClear();
});

const changedNow: Reply = ok({});
changedNow.body = { plan: 'pro3', interval: 'month', effective: 'now', appliesAt: null };

describe('ChangePlanDialog', () => {
  it('shows the current plan, the family tabs, the sizes and the interval switch', async () => {
    await open(makeSubscription(), 5);
    expect(pageText()).toContain('Now: Pro, 5 sites, monthly');
    expect(buttonByName('Pro')?.getAttribute('aria-pressed')).toBe('true');
    expect(buttonByName('Agency')?.getAttribute('aria-pressed')).toBe('false');
    expect(size(1)).toBeTruthy();
    expect(size(3)).toBeTruthy();
    expect(size(5)?.getAttribute('aria-pressed')).toBe('true');
    expect(buttonByName('Monthly')?.getAttribute('aria-pressed')).toBe('true');
    expect(buttonByName('Annual, 2 months free')).toBeTruthy();
  });

  it('reads sizes and prices from the plan table', async () => {
    await open(makeSubscription(), 5);
    expect(size(3)?.textContent).toContain('$49');
    await click(buttonByName('Agency'));
    expect(size(10)?.textContent).toContain('$199');
    await click(buttonByName('Annual, 2 months free'));
    expect(size(10)?.textContent).toContain('$1,990/yr');
    expect(size(50)?.textContent).toContain('$7,990/yr');
  });

  it('keeps the current plan selected, so confirm is disabled until the target differs', async () => {
    await open(makeSubscription(), 5);
    expect(confirm()).toBeFalsy();
    expect(buttonByName('This is your plan')?.disabled).toBe(true);
  });

  it('confirms an upgrade with a message that names the new plan', async () => {
    await open(makeSubscription({ plan: 'pro1' }), 1, { [CHANGE]: changedNow });
    await click(size(3));
    await click(confirm());
    expect(toast).toHaveBeenCalledWith({
      title: 'Plan changed',
      description: 'Your plan is now Pro 3 sites.',
    });
  });

  it('confirms a downgrade with the date it starts', async () => {
    await open(makeSubscription(), 2);
    await click(size(3));
    await click(confirm());
    expect(toast).toHaveBeenCalledWith({
      title: 'Plan change scheduled',
      description: 'Your plan changes to Pro 3 sites on 19 January 2027.',
    });
  });

  it('during a trial, says the trial keeps its end date and when the first charge comes', async () => {
    const trial = makeSubscription({
      plan: 'pro1',
      status: 'trialing',
      trialEnd: '2026-12-27T14:40:33.000Z',
    });
    await open(trial, 1, { [CHANGE]: changedNow });
    await click(size(3));
    expect(pageText()).toContain(
      'Your trial continues until 27 December 2026. The first charge is on that day.',
    );
    await click(confirm());
    expect(toast).toHaveBeenCalledWith({
      title: 'Plan changed',
      description: 'Your plan is now Pro 3 sites. Your trial runs until 27 December 2026.',
    });
  });

  it('sends no success message when the change fails', async () => {
    await open(makeSubscription({ plan: 'pro3' }), 3, {
      [CHANGE]: { status: 502, body: { code: 'POLAR_FAILED', error: 'No.' } },
    });
    await click(size(5));
    await click(confirm());
    expect(toast).not.toHaveBeenCalled();
  });

  it('a downgrade below the live sites shows the picker, oldest checked first', async () => {
    await open(makeSubscription(), 5);
    await click(size(3));
    expect(document.querySelector('fieldset legend')?.textContent).toBe('Keep 3 of your 5 sites');
    expect(boxes().map((b) => b.checked)).toEqual([true, true, true, false, false]);
    expect(confirm()?.textContent).toBe('Change on 19 January 2027 to Pro 3 sites');
  });

  it('keeps confirm disabled until exactly the limit is checked', async () => {
    await open(makeSubscription(), 5);
    await click(size(3));
    expect(confirm()?.disabled).toBe(false);
    await click(boxes()[0]);
    expect(confirm()?.disabled).toBe(true);
    await click(boxes()[3]);
    await click(boxes()[4]);
    expect(confirm()?.disabled).toBe(true);
    await click(boxes()[4]);
    expect(confirm()?.disabled).toBe(false);
  });

  it('says which sites pause and that they keep their data', async () => {
    await open(makeSubscription(), 5);
    await click(size(3));
    expect(pageText()).toContain(
      'You keep your current plan until 19 January 2027. Then these sites pause: site4.example.com, site5.example.com. Paused sites keep their data.',
    );
    await click(boxes()[3]);
    await click(boxes()[0]);
    expect(pageText()).toContain('Then these sites pause: site1.example.com, site5.example.com.');
  });

  it('sends the plan, the interval and the sites to keep on a downgrade', async () => {
    const mock = await open(makeSubscription(), 5);
    await click(size(3));
    await click(boxes()[0]);
    await click(boxes()[3]);
    await click(confirm());
    expect(sentBodies(mock, CHANGE)).toEqual([
      { plan: 'pro3', interval: 'month', keepDomainIds: ['d2', 'd3', 'd4'] },
    ]);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('sends no sites on an upgrade, and says it applies now', async () => {
    const mock = await open(makeSubscription({ plan: 'pro3' }), 3);
    await click(buttonByName('Agency'));
    await click(size(10));
    expect(document.querySelector('fieldset')).toBeNull();
    expect(confirm()?.textContent).toBe('Change now to Agency 10 sites');
    await click(confirm());
    expect(sentBodies(mock, CHANGE)).toEqual([{ plan: 'agency10', interval: 'month' }]);
  });

  it('treats monthly to annual on the same size as an upgrade', async () => {
    const mock = await open(makeSubscription({ plan: 'pro3' }), 3);
    await click(buttonByName('Annual, 2 months free'));
    expect(confirm()?.textContent).toBe('Change now to Pro 3 sites, annual');
    await click(confirm());
    expect(sentBodies(mock, CHANGE)).toEqual([{ plan: 'pro3', interval: 'year' }]);
  });

  it('names the interval when only the interval changes, annual to monthly too', async () => {
    await open(makeSubscription({ plan: 'pro3', interval: 'year' }), 3);
    await click(buttonByName('Monthly'));
    expect(confirm()?.textContent).toBe('Change on 19 January 2027 to Pro 3 sites, monthly');
  });

  it('leaves the interval out when the size changes too', async () => {
    await open(makeSubscription({ plan: 'pro3' }), 3);
    await click(size(5));
    await click(buttonByName('Annual, 2 months free'));
    expect(confirm()?.textContent).toBe('Change now to Pro 5 sites');
  });

  it('writes 1 site, not 1 sites', async () => {
    await open(makeSubscription({ plan: 'pro3' }), 1);
    await click(size(1));
    expect(confirm()?.textContent).toBe('Change on 19 January 2027 to Pro 1 site');
    expect(confirm()?.textContent).not.toContain('1 sites');
  });

  it('needs no picker when the live sites already fit the smaller plan', async () => {
    const mock = await open(makeSubscription(), 2);
    await click(size(3));
    expect(document.querySelector('fieldset')).toBeNull();
    expect(pageText()).toContain('You keep your current plan until 19 January 2027.');
    await click(confirm());
    expect(sentBodies(mock, CHANGE)).toEqual([{ plan: 'pro3', interval: 'month' }]);
  });

  it('shows the server message in an alert and stays open', async () => {
    await open(makeSubscription({ plan: 'pro3' }), 3, {
      [CHANGE]: {
        status: 502,
        body: { code: 'POLAR_FAILED', error: 'We could not reach the billing service.' },
      },
    });
    await click(size(5));
    await click(confirm());
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      'We could not reach the billing service.',
    );
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  });
});
