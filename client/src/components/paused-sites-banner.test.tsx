// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import {
  buttonByName,
  cleanup,
  click,
  ok,
  pageText,
  render,
  requestedPaths,
  stubFetch,
  type Reply,
  type Routes,
} from './search-console/test-utils';
import { csrf, sentBodies } from './ai-visibility/test-fixtures';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { SubscriptionResponse } from '@/lib/api-billing';
import { makeSites } from './billing/test-fixtures';
import { PausedSiteNotice, PausedSitesBanner } from './paused-sites-banner';

const SUBSCRIPTION = '/api/polar/subscription';
const PICK = '/api/sites/pick';

/** Five sites, the 2nd and 4th paused. A plan of 3 keeps d1, d3, d5 active in the picker. */
function sitesWithPaused(n: number, pausedIdx: number[]) {
  return makeSites(n).map((s, i) => ({
    ...s,
    pausedAt: pausedIdx.includes(i) ? '2026-12-01T00:00:00.000Z' : null,
  }));
}

function subscription(over: Partial<SubscriptionResponse> = {}): Reply {
  return {
    body: { subscription: null, siteLimit: 3, sites: { active: 3, paused: 2 }, ...over },
  };
}

const picked: Reply = { body: { paused: ['d2', 'd4'], resumed: [] } };
const boxes = () => [...document.querySelectorAll<HTMLInputElement>('fieldset input')];
const confirm = () => buttonByName('Keep these sites');

async function open(routes: Routes = {}, sites = sitesWithPaused(5, [1, 3])) {
  const mock = stubFetch({ ...csrf, [SUBSCRIPTION]: subscription(), [PICK]: picked, ...routes });
  await render(<PausedSitesBanner sites={sites} />);
  return mock;
}

afterEach(cleanup);

describe('PausedSitesBanner', () => {
  it('shows nothing and asks for no subscription when no site is paused', async () => {
    const mock = await open({}, sitesWithPaused(3, []));
    expect(pageText()).toBe('');
    expect(requestedPaths(mock)).not.toContain(SUBSCRIPTION);
  });

  it('names the plan limit and the number of paused sites', async () => {
    await open();
    expect(pageText()).toContain(
      'Your plan has 3 sites. 2 sites are paused. Paused sites keep their data, but GenReady does not track or check them.',
    );
    expect(buttonByName('Pick the sites to keep')).toBeTruthy();
  });

  it('uses the singular for one site', async () => {
    await open(
      { [SUBSCRIPTION]: subscription({ siteLimit: 1, sites: { active: 1, paused: 1 } }) },
      sitesWithPaused(2, [1]),
    );
    expect(pageText()).toContain('Your plan has 1 site. 1 site is paused.');
  });

  it('shows nothing while the plan limit is unknown', async () => {
    await open({ [SUBSCRIPTION]: subscription({ siteLimit: null }) });
    expect(pageText()).toBe('');
  });

  it('shows nothing when the subscription does not report paused sites', async () => {
    await open({ [SUBSCRIPTION]: subscription({ sites: { active: 3, paused: 0 } }) });
    expect(pageText()).toBe('');
  });

  it('opens a picker with the active sites checked', async () => {
    await open();
    await click(buttonByName('Pick the sites to keep'));
    expect(document.querySelector('fieldset legend')?.textContent).toBe('Keep 3 of your 5 sites');
    expect(boxes().map((b) => b.checked)).toEqual([true, false, true, false, true]);
    expect(confirm()?.disabled).toBe(false);
  });

  // A pick of fewer sites than the limit leaves the rest to the fill rule, so "the others" is wrong.
  it('says that sites over the plan limit pause, not "the others"', async () => {
    await open();
    await click(buttonByName('Pick the sites to keep'));
    const text = document.body.textContent ?? '';
    expect(text).toContain('Sites over your plan limit pause and keep their data.');
    expect(text).not.toContain('The others pause');
  });

  it('disables confirm when no site or too many sites are checked', async () => {
    await open();
    await click(buttonByName('Pick the sites to keep'));
    await click(boxes()[1]);
    expect(confirm()?.disabled).toBe(true);
    await click(boxes()[1]);
    for (const box of [boxes()[0], boxes()[2], boxes()[4]]) await click(box);
    expect(confirm()?.disabled).toBe(true);
  });

  it('allows fewer sites than the limit', async () => {
    await open();
    await click(buttonByName('Pick the sites to keep'));
    await click(boxes()[0]);
    await click(boxes()[2]);
    expect(boxes().filter((b) => b.checked)).toHaveLength(1);
    expect(confirm()?.disabled).toBe(false);
  });

  it('posts the chosen ids, refreshes the lists and closes', async () => {
    const mock = await open();
    await click(buttonByName('Pick the sites to keep'));
    await click(boxes()[4]);
    await click(boxes()[3]);
    await click(confirm());
    expect(sentBodies(mock, PICK)).toEqual([{ keepDomainIds: ['d1', 'd3', 'd4'] }]);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    const paths = requestedPaths(mock);
    expect(paths.filter((p) => p === SUBSCRIPTION)).toHaveLength(2);
  });

  it('shows the server message in an alert and stays open', async () => {
    await open({
      [PICK]: {
        status: 429,
        body: { code: 'RATE_LIMITED', error: 'Too many changes. Try again later.' },
      },
    });
    await click(buttonByName('Pick the sites to keep'));
    await click(confirm());
    expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toContain(
      'Too many changes. Try again later.',
    );
  });
});

describe('PausedSitesBanner: after a pick', () => {
  it('invalidates the open site pages, so a dashboard drops its notice', async () => {
    stubFetch({ ...csrf, [SUBSCRIPTION]: subscription(), [PICK]: picked });
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    client.setQueryData(['domain', 'd2'], { domain: { id: 'd2', pausedAt: '2026-12-01' } });
    await render(
      <QueryClientProvider client={client}>
        <PausedSitesBanner sites={sitesWithPaused(5, [1, 3])} />
      </QueryClientProvider>,
    );
    expect(client.getQueryState(['domain', 'd2'])?.isInvalidated).toBe(false);
    await click(buttonByName('Pick the sites to keep'));
    await click(confirm());
    expect(client.getQueryState(['domain', 'd2'])?.isInvalidated).toBe(true);
  });
});

describe('paused notices are polite', () => {
  it('the banner and the dashboard notice are status regions, not alerts', async () => {
    await open();
    expect(document.querySelector('[role="status"]')?.textContent).toContain('2 sites are paused');
    expect(document.querySelector('[role="alert"]')).toBeNull();
    cleanup();
    stubFetch({
      ...csrf,
      '/api/domains': { body: { domains: sitesWithPaused(5, [1]) } },
      [SUBSCRIPTION]: subscription(),
    });
    await render(<PausedSiteNotice />);
    expect(document.querySelector('[role="status"]')?.textContent).toContain(
      'This site is paused.',
    );
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });
});

describe('PausedSiteNotice', () => {
  async function notice(routes: Routes = {}) {
    const sites = sitesWithPaused(5, [1, 3]);
    const mock = stubFetch({
      ...csrf,
      '/api/domains': { body: { domains: sites } },
      [SUBSCRIPTION]: subscription(),
      [PICK]: picked,
      ...routes,
    });
    await render(<PausedSiteNotice />);
    return mock;
  }

  it('says the site is paused and offers the picker', async () => {
    await notice();
    expect(pageText()).toContain('This site is paused.');
    expect(pageText()).toContain('Paused sites keep their data');
    await click(buttonByName('Pick the sites to keep'));
    expect(boxes()).toHaveLength(5);
  });

  it('keeps the message and drops the button while the plan limit is unknown', async () => {
    await notice({ [SUBSCRIPTION]: subscription({ siteLimit: null }) });
    expect(pageText()).toContain('This site is paused.');
    expect(buttonByName('Pick the sites to keep')).toBeUndefined();
  });
});
