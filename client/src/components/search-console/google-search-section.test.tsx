// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import type {
  ConnectionView,
  SearchConsoleDaily,
  SearchConsoleSummary,
} from '@shared/searchConsoleTypes';
import {
  buttonByName,
  cleanup,
  disabled,
  notFound,
  ok,
  pageText,
  planRequired,
  render,
  requestedPaths,
  stubFetch,
  type Routes,
} from './test-utils';

const auth = {
  user: { plan: 'pro' } as { plan: string } | null,
  isAdmin: false,
  account: null as { role: string } | null,
};
const trackEvent = vi.fn();
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => auth }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/lib/analytics', () => ({ trackEvent: (...a: unknown[]) => trackEvent(...a) }));

const { GoogleSearchSection } = await import('./google-search-section');

const DOMAIN = '33333333-3333-4333-8333-333333333333';
const SUMMARY = `/api/domains/${DOMAIN}/search-console/summary`;
const DAILY = `/api/domains/${DOMAIN}/search-console/daily`;
const range = { start: '2026-11-10', end: '2026-12-07' };

const connection: ConnectionView = {
  id: 'c1',
  googleEmail: 'owner@example.com',
  status: 'active',
  properties: [
    { siteUrl: 'sc-domain:example.com', permissionLevel: 'siteOwner', domainIds: [DOMAIN] },
  ],
};

const okSummary: SearchConsoleSummary = {
  status: 'ok',
  property: 'sc-domain:example.com',
  filtered: false,
  range,
  ai: { clicks: 56, impressions: 1234 },
  pages: [
    {
      url: 'https://example.com/pricing',
      clicks: 40,
      impressions: 900,
      openIssues: 3,
      reportId: 'r1',
    },
    { url: 'https://example.com/blog', clicks: 12, impressions: 300, openIssues: 2 },
  ],
};

const daily: SearchConsoleDaily = { status: 'ok', series: [], markers: [] };

function routes(summary: SearchConsoleSummary, extra: Routes = {}): Routes {
  return {
    '/api/search-console/connections': ok([connection]),
    [SUMMARY]: ok(summary),
    [DAILY]: ok(daily),
    ...extra,
  };
}

async function show(r: Routes) {
  const fetchMock = stubFetch(r);
  await render(<GoogleSearchSection domainId={DOMAIN} hostname="example.com" />);
  return fetchMock;
}

afterEach(() => {
  cleanup();
  auth.user = { plan: 'pro' };
  auth.isAdmin = false;
  auth.account = null;
});

describe('GoogleSearchSection states', () => {
  it('says Search Console is not configured, with no Connect button', async () => {
    await show({ '/api/search-console/connections': notFound, [SUMMARY]: notFound });
    expect(pageText()).toContain('Google Search Console is not configured.');
    expect(buttonByName('Connect Google Search Console')).toBeUndefined();
  });

  it('links the not configured state to the help article', async () => {
    await show({ '/api/search-console/connections': notFound, [SUMMARY]: notFound });
    expect(document.querySelector('a[href="/help/connect-google-search-console"]')).not.toBeNull();
  });

  it('renders nothing when the server switched Search Console off', async () => {
    const fetchMock = await show({
      '/api/search-console/connections': disabled,
      [SUMMARY]: disabled,
    });
    expect(document.querySelector('#google-search-heading')).toBeNull();
    expect(pageText()).toBe('');
    expect(requestedPaths(fetchMock)).not.toContain(SUMMARY);
  });

  it('offers Connect when the account has no connection', async () => {
    const fetchMock = await show({ '/api/search-console/connections': ok([]) });
    expect(buttonByName('Connect Google Search Console')).toBeDefined();
    expect(pageText()).toContain('On the Google screen, tick the box for Search Console data.');
    expect(requestedPaths(fetchMock)).not.toContain(SUMMARY);
  });

  it('offers a team member no Connect button and names who can connect', async () => {
    auth.account = { role: 'member' };
    await show({ '/api/search-console/connections': ok([]) });
    expect(buttonByName('Connect Google Search Console')).toBeUndefined();
    expect(pageText()).toContain('Only the account owner can connect Google Search Console.');
  });

  it('offers a team member no Reconnect button', async () => {
    auth.account = { role: 'member' };
    await show(routes({ status: 'revoked', property: 'sc-domain:example.com', range }));
    expect(buttonByName('Reconnect Google Search Console')).toBeUndefined();
    expect(pageText()).toContain('Only the account owner can connect Google Search Console.');
  });

  it('says when no property matches the domain', async () => {
    await show(routes({ status: 'no_property', range }));
    expect(pageText()).toContain('No Search Console property matches this domain.');
  });

  it('offers Reconnect when Google access ended', async () => {
    await show(routes({ status: 'revoked', property: 'sc-domain:example.com', range }));
    expect(buttonByName('Reconnect Google Search Console')).toBeDefined();
    expect(pageText()).toContain('On the Google screen, tick the box for Search Console data.');
  });

  it('offers Reconnect, not No property, when only a revoked connection matches', async () => {
    const revoked: ConnectionView = {
      ...connection,
      status: 'revoked',
      // After a property refresh the revoked connection has no links left.
      properties: [
        { siteUrl: 'sc-domain:example.com', permissionLevel: 'siteOwner', domainIds: [] },
      ],
    };
    await show({
      ...routes({ status: 'revoked', property: 'sc-domain:example.com', range }),
      '/api/search-console/connections': ok([revoked]),
    });
    expect(buttonByName('Reconnect Google Search Console')).toBeDefined();
    expect(pageText()).toContain('Google access for sc-domain:example.com ended.');
    expect(pageText()).not.toContain('No Search Console property matches this domain.');
  });

  it('says when Google data could not be loaded', async () => {
    await show(routes({ status: 'error', range }));
    expect(pageText()).toContain('Could not load Google data. Try again later.');
  });

  it('says No data yet when Google has nothing for the site', async () => {
    await show(routes({ ...okSummary, ai: { clicks: 0, impressions: 0 }, pages: [] }));
    expect(pageText()).toContain('No data yet.');
  });
});

describe('GoogleSearchSection with web traffic but no AI numbers', () => {
  it('shows the totals and the pages section, not No data yet', async () => {
    await show(
      routes({ ...okSummary, ai: { clicks: 0, impressions: 0 }, pages: [], hasWebTraffic: true }),
    );
    const text = pageText();
    // The section heading is followed by the totals, not by "No data yet."
    expect(text).not.toContain('Google SearchNo data yet.');
    expect(text).toContain('Google AI answers, last 28 days: 0 impressions, 0 clicks');
    expect(text).toContain('No page with traffic has open issues.');
  });
});

describe('GoogleSearchSection data', () => {
  it('shows the 28-day AI totals', async () => {
    await show(routes(okSummary));
    expect(pageText()).toContain('Google AI answers, last 28 days: 1,234 impressions, 56 clicks');
  });

  it('names the property when the data is filtered or the AI scope is the whole property', async () => {
    await show(routes({ ...okSummary, filtered: true, aiScopeWholeProperty: true }));
    const text = pageText();
    expect(text).toContain('Data from sc-domain:example.com, filtered to example.com');
    expect(text).toContain('AI numbers cover the whole property sc-domain:example.com.');
  });

  it('links a page to its report, or to the issues of the site when it has none', async () => {
    await show(routes(okSummary));
    expect(pageText()).toContain('Pages with traffic and open issues');
    const links = [...document.querySelectorAll('[data-testid="gsc-pages"] a')].map((a) =>
      a.getAttribute('href'),
    );
    expect(links).toEqual(['/dashboard/report/r1', `/dashboard/domains/${DOMAIN}/issues`]);
  });

  it('lists every page with traffic when the site has no findings', async () => {
    await show(routes({ ...okSummary, noFindings: true }));
    expect(pageText()).toContain('Pages with traffic');
    expect(pageText()).not.toContain('Pages with traffic and open issues');
  });
});

describe('GoogleSearchSection plans', () => {
  it('shows the upgrade card on the free plan and requests no series', async () => {
    auth.user = { plan: 'free' };
    const fetchMock = await show(routes(okSummary));
    expect(document.querySelector('[data-testid="gsc-upgrade"]')).not.toBeNull();
    expect(requestedPaths(fetchMock).some((p) => p.startsWith(DAILY))).toBe(false);
    expect(trackEvent).toHaveBeenCalledTimes(1);
    expect(trackEvent).toHaveBeenCalledWith('search_console_upgrade_prompt_seen', {
      domainId: DOMAIN,
    });
  });

  it('requests the 28-day series on a paid plan', async () => {
    const fetchMock = await show(routes(okSummary));
    expect(requestedPaths(fetchMock)).toContain(`${DAILY}?range=28d`);
    expect(document.querySelector('[data-testid="gsc-upgrade"]')).toBeNull();
  });

  it('shows the upgrade card when the server answers PLAN_REQUIRED', async () => {
    await show(routes(okSummary, { [DAILY]: planRequired }));
    expect(document.querySelector('[data-testid="gsc-upgrade"]')).not.toBeNull();
  });
});
