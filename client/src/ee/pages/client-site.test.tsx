// @vitest-environment jsdom
import { cloneElement, type ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buttonByName,
  cleanup,
  click,
  pageText,
  render,
  stubFetch,
  type Reply,
} from '@/components/search-console/test-utils';
import {
  BRIEF_ID,
  articleContent,
  briefSummary,
  briefView,
  csrf,
  gapList,
  gapPlace,
  week,
} from '@/components/ai-visibility/test-fixtures';
import { actionLabels } from '@/lib/gap-places';

// jsdom has no layout, so ResponsiveContainer measures 0 and draws nothing.
vi.mock('recharts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('recharts')>()),
  ResponsiveContainer: ({ children }: { children: ReactElement }) =>
    cloneElement(children, { width: 800, height: 240 } as never),
}));

const { ClientSiteContent } = await import('./client-site');

const SITE = '77777777-7777-4777-8777-777777777777';
const SITE_URL = `/api/ee/client/sites/${SITE}`;

const audit = (over: Record<string, unknown> = {}) => ({
  score: 82,
  scoreThen: 76,
  scoreThenAt: '2026-11-20',
  open: 7,
  bySeverity: { critical: 1, high: 2, medium: 3, low: 1 },
  byCategory: { content: 3, crawlability: 2, discovery: 0, agent_readiness: 2 },
  topOpen: [
    {
      ruleId: 'a.a',
      label: 'Robots file blocks AI crawlers',
      severity: 'critical',
      category: 'crawlability',
      pages: 12,
    },
    {
      ruleId: 'a.b',
      label: 'No llms.txt file',
      severity: 'high',
      category: 'agent_readiness',
      pages: 1,
    },
  ],
  fixedInPeriod: [
    { ruleId: 'f.a', label: 'Missing page titles', pages: 12, date: '2026-12-20' },
    { ruleId: 'f.b', label: 'Slow server answer', pages: 1, date: '2026-12-02' },
  ],
  fixedInPeriodMore: { count: 0, pages: 0 },
  fixedInPeriodTotal: 13,
  fixedSinceStart: 9,
  regressionsOpen: 31,
  regressions: [
    {
      ruleId: 'x.y',
      label: 'Sitemap is missing',
      pages: null,
      regressedAt: '2026-12-20T00:00:00Z',
    },
  ],
  ...over,
});

const siteBody = (over: Record<string, unknown> = {}) => ({
  site: { domainId: SITE, hostname: 'acme.test', displayName: 'Acme Shop', score: 82 },
  audit: audit(),
  gaps: (({ briefsLeft: _b, monthLabel: _m, ...rest }) => rest)(gapList()),
  ...over,
});

const visibilityBody = {
  state: 'active',
  latestWeek: week('2026-12-14'),
  series: [week('2026-12-07'), week('2026-12-14')],
  markers: [],
  topSources: [],
};

async function show(routes: Record<string, Reply>) {
  const mock = stubFetch({
    ...csrf,
    [SITE_URL]: { body: siteBody() },
    [`${SITE_URL}/visibility`]: { body: visibilityBody },
    ...routes,
  });
  await render(<ClientSiteContent domainId={SITE} />);
  return mock;
}

afterEach(cleanup);

describe('Client portal: one site', () => {
  it('shows the overview, the AI visibility chart and the gap list', async () => {
    await show({});
    const text = pageText();
    expect(text).toContain('Acme Shop');
    expect(text).toContain('AI readiness');
    expect(text).toContain('82');
    expect(text).toContain('Issues found');
    expect(text).toContain("Agency's work");
    expect(text).toContain('AI visibility');
    expect(text).toContain('Week by week');
    expect(text).toContain('Where to add your site');
    expect(text).toContain('The best AI tools');
  });

  it('shows the score and its change since the earlier scan', async () => {
    await show({});
    expect(pageText()).toContain('+6 since 20 Nov 2026');
  });

  it('shows a fall and no change as they are', async () => {
    await show({ [SITE_URL]: { body: siteBody({ audit: audit({ scoreThen: 85 }) }) } });
    expect(pageText()).toContain('-3 since 20 Nov 2026');
    cleanup();
    await show({ [SITE_URL]: { body: siteBody({ audit: audit({ scoreThen: 82 }) }) } });
    expect(pageText()).toContain('No change since 20 Nov 2026');
  });

  it('shows the score and no change line when there is no earlier scan', async () => {
    await show({
      [SITE_URL]: { body: siteBody({ audit: audit({ scoreThen: null, scoreThenAt: null }) }) },
    });
    expect(pageText()).toContain('82');
    expect(pageText()).not.toMatch(/(No change|[+-]\d+) since/);
  });

  it('says there is no scan yet and still shows the other blocks', async () => {
    await show({
      [SITE_URL]: {
        body: siteBody({ audit: audit({ score: null, scoreThen: null, scoreThenAt: null }) }),
      },
    });
    const text = pageText();
    expect(text).toContain('No scan yet.');
    expect(text).toContain('Issues found');
    expect(text).toContain("Agency's work");
  });

  it('shows the issue counts by severity and by category, and the top issues without fix steps', async () => {
    await show({});
    const text = pageText();
    expect(text).toContain('7 open issues');
    for (const word of ['Critical', 'High', 'Medium', 'Low']) expect(text).toContain(word);
    expect(text).toContain('Agent readiness');
    expect(text).toContain('Crawlability');
    expect(text).toContain('Robots file blocks AI crawlers');
    expect(text).toContain('No llms.txt file');
    expect(text).toContain('12 pages');
    expect(text).toContain('1 page');
    expect(text).not.toContain('1 pages');
    expect(text.toLowerCase()).not.toContain('how to fix');
  });

  it('says there are no open issues and shows no list', async () => {
    await show({
      [SITE_URL]: {
        body: siteBody({
          audit: audit({
            open: 0,
            bySeverity: { critical: 0, high: 0, medium: 0, low: 0 },
            byCategory: { content: 0, crawlability: 0, discovery: 0, agent_readiness: 0 },
            topOpen: [],
          }),
        }),
      },
    });
    expect(pageText()).toContain('No open issues.');
    expect(document.querySelector('[aria-label="Open issues"]')).toBeNull();
  });

  it("shows the agency's work: the fixes with their dates, the count since the start and the regressions", async () => {
    await show({});
    const text = pageText();
    expect(text).toContain('Missing page titles · 12 pages · 20 Dec 2026');
    expect(text).toContain('Slow server answer · 1 page · 2 Dec 2026');
    expect(text).not.toContain('and 0 more');
    expect(text).not.toMatch(/and \d+ more/);
    expect(text).toContain('Fixed in the last 28 days');
    expect(text).toContain('Fixed since the start');
    expect(text).toContain('9');
    expect(text).toContain('Open regressions31');
    expect(text).toContain('Sitemap is missing');
    expect(text).toContain('Back since 20 Dec 2026');
  });

  it('says how many pages the fix list leaves out', async () => {
    await show({
      [SITE_URL]: {
        body: siteBody({
          audit: audit({ fixedInPeriodTotal: 20, fixedInPeriodMore: { count: 7, pages: 7 } }),
        }),
      },
    });
    expect(pageText()).toContain('and 7 more pages');
  });

  it('says fixes, not pages, when a hidden rule is site-wide, and "1 more fix" for one', async () => {
    await show({
      [SITE_URL]: {
        body: siteBody({
          audit: audit({ fixedInPeriodTotal: 20, fixedInPeriodMore: { count: 1, pages: null } }),
        }),
      },
    });
    expect(pageText()).toContain('and 1 more fix');
    expect(pageText()).not.toContain('more pages');
  });

  it('shows Site-wide for a rule that has no page count, and the pages of a regression', async () => {
    await show({});
    const text = pageText();
    expect(text).toContain('Sitemap is missing · Site-wide');
  });

  it('says that no fix was checked in the period', async () => {
    await show({
      [SITE_URL]: {
        body: siteBody({
          audit: audit({ fixedInPeriod: [], fixedInPeriodTotal: 0, regressions: [] }),
        }),
      },
    });
    expect(pageText()).toContain('No fixes checked in the last 28 days.');
  });

  it('shows no button that makes a plan', async () => {
    await show({});
    const label = actionLabels('article', 'zapier.com').get;
    expect(buttonByName(label)).toBeUndefined();
    expect(pageText()).not.toContain('plans left');
    expect(pageText()).not.toContain(label);
  });

  it('opens a plan of the site in a dialog with no action', async () => {
    const withPlan = siteBody({
      gaps: (({ briefsLeft: _b, monthLabel: _m, ...rest }) => rest)(
        gapList({
          places: [gapPlace({ brief: { id: BRIEF_ID, status: 'done' } })],
          briefs: [briefSummary()],
        }),
      ),
    });
    const mock = await show({
      [SITE_URL]: { body: withPlan },
      [`${SITE_URL}/plans/${BRIEF_ID}`]: {
        body: briefView({ status: 'done', content: articleContent, resultUrl: null }),
      },
    });
    await click(buttonByName(actionLabels('article', 'zapier.com').open));
    expect(pageText()).toContain('A list of tools by Zapier.');
    expect(buttonByName('I did it')).toBeUndefined();
    expect(buttonByName('Dismiss')).toBeUndefined();
    const paths = mock.mock.calls.map(([u]) => String(u));
    expect(paths).toContain(`${SITE_URL}/plans/${BRIEF_ID}`);
  });

  it('asks only the client portal routes', async () => {
    const mock = await show({});
    const paths = mock.mock.calls.map(([u]) => new URL(String(u), 'http://x').pathname);
    for (const path of paths) {
      expect(path === '/api/csrf-token' || path.startsWith('/api/ee/client/'), path).toBe(true);
    }
  });

  it('says the site is no longer shared on a 404 and links to the list', async () => {
    await show({
      [SITE_URL]: {
        status: 404,
        body: { code: 'NOT_FOUND', message: 'This site is not shared with you.' },
      },
    });
    expect(pageText()).toContain('This site is no longer shared with you.');
    const back = [...document.querySelectorAll('a')].find(
      (a) => a.getAttribute('href') === '/client',
    );
    expect(back).toBeDefined();
  });

  it('shows the message of the server when the portal is off', async () => {
    await show({
      [SITE_URL]: {
        status: 403,
        body: {
          code: 'CLIENT_ACCESS_OFF',
          message: 'The client portal of this agency is off. Ask the agency to turn it on again.',
        },
      },
    });
    expect(pageText()).toContain('The client portal of this agency is off.');
  });
});
