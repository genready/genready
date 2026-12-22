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

const siteBody = (over: Record<string, unknown> = {}) => ({
  site: { domainId: SITE, hostname: 'acme.test', displayName: 'Acme Shop', score: 82 },
  findings: {
    open: 7,
    verifiedInPeriod: 4,
    regressions: [
      {
        findingId: 'f1',
        ruleId: 'x.y',
        label: 'Robots file blocks AI crawlers',
        primaryUrl: null,
        regressedAt: '2026-12-20T00:00:00Z',
      },
    ],
  },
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
    expect(text).toContain('Overview');
    expect(text).toContain('82');
    expect(text).toContain('Open findings');
    expect(text).toContain('Fixed in the last 28 days');
    expect(text).toContain('Robots file blocks AI crawlers');
    expect(text).toContain('AI visibility');
    expect(text).toContain('Week by week');
    expect(text).toContain('Where to add your site');
    expect(text).toContain('The best AI tools');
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
