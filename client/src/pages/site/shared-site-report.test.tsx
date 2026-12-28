// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Route, Switch } from 'wouter';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buttonByName,
  cleanup,
  click,
  notFound,
  pageText,
  render,
  requestedPaths,
  stubFetch,
  type Routes,
} from '@/components/search-console/test-utils';
import { DOMAIN } from '@/components/ai-visibility/test-fixtures';
import SharedSiteReport from './shared-site-report';
import {
  h1,
  issue,
  lastComplete,
  linkByName,
  OLD,
  pageRow,
  parts,
  run,
  RUN,
  siteAnswer,
  type RunStatus,
} from './test-utils';

const auth = vi.hoisted(() => ({ user: null as { plan: string; role: string } | null }));
vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({ ...auth, isAdmin: false, account: null, isLoading: false }),
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));

// Each part of the report is a marker with its name. With \`view.real\` it is the
// component itself, for the tests of the headings.
const view = vi.hoisted(() => ({ real: false }));
const part = vi.hoisted(() => async (load: () => Promise<unknown>, key: string, name: string) => {
  const { createElement } = await import('react');
  const original = ((await load()) as Record<string, React.FunctionComponent<object>>)[key];
  return {
    [key]: (props: object) =>
      view.real ? createElement(original, props) : createElement('div', { 'data-part': name }),
  };
});
vi.mock('@/components/header', () => ({ Header: () => <div data-testid="public-header" /> }));
vi.mock('@/components/footer', () => ({ Footer: () => <div data-testid="public-footer" /> }));
vi.mock('@/components/report-header', (load) => part(load, 'ReportHeader', 'report-header'));
vi.mock('@/components/domain-issues-trend', (load) => part(load, 'DomainIssuesTrend', 'trend'));
vi.mock('@/components/ranked-pages-table', (load) => part(load, 'RankedPagesTable', 'pages'));
vi.mock('@/components/section-grades', (load) => part(load, 'SectionGrades', 'grades'));
vi.mock('@/components/ai-access-map', (load) => part(load, 'AiAccessMap', 'ai-access'));
vi.mock('@/components/llms-coverage-card', (load) => part(load, 'LlmsCoverageCard', 'llms'));
vi.mock('@/components/agent-standards-card', (load) =>
  part(load, 'AgentStandardsCard', 'standards'),
);
vi.mock('@/components/schema-consistency-card', (load) =>
  part(load, 'SchemaConsistencyCard', 'schema'),
);
vi.mock('@/components/domain-fix-files-card', (load) =>
  part(load, 'DomainFixFilesCard', 'fix-files'),
);
vi.mock('@/components/site-analysis-delta-card', (load) =>
  part(load, 'SiteAnalysisDeltaCard', 'delta'),
);
vi.mock('@/components/domain-score-history-chart', (load) =>
  part(load, 'DomainScoreHistoryChart', 'history'),
);
vi.mock('@/components/domain-issues-section', async (load) => {
  const { useHelpPanel } = await import('@/components/ui/help-panel');
  const { DomainIssuesSection: Original } =
    await load<typeof import('@/components/domain-issues-section')>();
  return {
    DomainIssuesSection: (props: React.ComponentProps<typeof Original>) => {
      const { openHelp } = useHelpPanel();
      if (view.real) return <Original {...props} />;
      return (
        <button type="button" data-part="issues" onClick={() => openHelp('issue-topic')}>
          {props.readOnly ? 'Help, read only' : 'Help'}
        </button>
      );
    },
  };
});

async function open(
  status: RunStatus,
  {
    answer,
    routes,
    hang,
  }: { answer?: Record<string, unknown>; routes?: Routes; hang?: boolean } = {},
) {
  const detail = { siteAnalysis: run(status), pages: [pageRow('/', 80)] };
  const fetch = stubFetch({
    [`/api/domains/${DOMAIN}`]: {
      body: siteAnswer(status, { answer: { isOwner: false, ...answer } }),
    },
    [`/api/site-analyses/${RUN}`]: { body: detail },
    [`/api/site-analyses/${OLD}`]: { body: { ...detail, siteAnalysis: lastComplete } },
    ...routes,
  });
  if (hang) fetch.mockImplementation(() => new Promise<Response>(() => {}));
  window.history.pushState({}, '', `/domains/${DOMAIN}?ref=mail&q=a%2520b`);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  await render(
    <QueryClientProvider client={client}>
      <Switch>
        <Route path="/domains/:id" component={SharedSiteReport} />
        <Route>
          <p>ANOTHER PAGE</p>
        </Route>
      </Switch>
    </QueryClientProvider>,
  );
  return { requests: () => requestedPaths(fetch) };
}

const REPORT = [
  'report-header',
  'issues',
  'trend',
  'pages',
  'grades',
  'ai-access',
  'llms',
  'standards',
  'schema',
];
const headings = () =>
  [...document.querySelectorAll('h1, h2, h3, h4, h5, h6')].map(
    (el) => [Number(el.tagName[1]), el.textContent ?? ''] as const,
  );
const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);
const publicFrame = () => !!byId('public-header') && !!byId('public-footer');

afterEach(() => {
  cleanup();
  auth.user = null;
  view.real = false;
});

describe('a request of the public report that fails', () => {
  it('the site: says so, and "Try again" opens the report', async () => {
    const down = { status: 500, body: { message: 'Down' } };
    const routes: Routes = { [`/api/domains/${DOMAIN}`]: down };
    await open('complete', { routes });
    expect(pageText()).toContain('Could not load this site');
    expect(pageText()).not.toContain('Site not found');
    expect(parts()).toEqual([]);
    expect(publicFrame()).toBe(true);
    stubFetch({
      [`/api/domains/${DOMAIN}`]: { body: siteAnswer('complete', { answer: { isOwner: false } }) },
    });
    await click(buttonByName('Try again'));
    expect(parts()).toContain('issues');
  });

  it('the pages: says so in their place', async () => {
    await open('complete', {
      routes: { [`/api/site-analyses/${RUN}`]: { status: 500, body: { message: 'Down' } } },
    });
    expect(pageText()).toContain('Could not load the pages.');
    expect(parts()).not.toContain('pages');
  });
});

describe('the shared report of a site', () => {
  it.each([null, { plan: 'pro', role: 'user' }])('is there to read for %o', async (user) => {
    auth.user = user;
    const { requests } = await open('complete');
    expect(parts()).toEqual(REPORT);
    expect(publicFrame()).toBe(true);
    expect(document.querySelector('nav, aside')).toBeNull();
    expect(h1()).toEqual(['example.com']);
    expect(headings().filter(([level]) => level === 2)).toEqual([
      [2, 'Overview'],
      [2, 'Issues and fixes'],
      [2, 'Pages'],
      [2, 'Agent readiness'],
    ]);
    expect(pageText()).toContain('Help, read only');
    // The routes of the other parts answer only the owner.
    const forOwners = /ai-visibility|ai-bots|search-console|usage|connections|fix-plan/;
    expect(requests().filter((path) => forOwners.test(path))).toEqual([]);
  });

  it('has Share as its only action', async () => {
    await open('complete');
    expect(buttonByName('Share site health report')).toBeDefined();
    expect(buttonByName('Download PDF')).toBeUndefined();
    expect(document.querySelector('[data-testid="button-rerun-site-analysis"]')).toBeNull();
    expect(pageText()).not.toMatch(
      /AI visibility|Google Search|AI bot visits|Scan again|Delete|Upgrade|Verify/,
    );
  });

  it('opens the help from the issues', async () => {
    await open('complete');
    await click(buttonByName('Help, read only'));
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  });

  it('after a failed scan shows the last report, without a word about the plan', async () => {
    await open('failed', {
      answer: { lastCompleteSiteAnalysis: lastComplete, nextRunRefusal: null },
    });
    expect(pageText()).toContain('Last site scan failed');
    expect(parts()).toEqual(REPORT);
    expect(buttonByName('Retry')).toBeUndefined();
  });

  it('sends the owner to the site in the app, with the query', async () => {
    await open('complete', { answer: { isOwner: true } });
    expect(window.location.pathname + window.location.search).toBe(
      `/dashboard/domains/${DOMAIN}?ref=mail&q=a%2520b`,
    );
  });

  it('says when the site is not there', async () => {
    await open(null, { routes: { [`/api/domains/${DOMAIN}`]: notFound } });
    expect(h1()).toEqual(['Site not found']);
    expect(publicFrame()).toBe(true);
  });

  it('asks a signed-out person to sign in, and comes back with the same query', async () => {
    const signedOut = { status: 401, body: { message: 'Not signed in' } };
    await open(null, { routes: { [`/api/domains/${DOMAIN}`]: signedOut } });
    expect(h1()).toEqual(['Sign in to see this site']);
    expect(publicFrame()).toBe(true);
    const returnTo = encodeURIComponent(`/domains/${DOMAIN}?ref=mail&q=a%2520b`);
    expect(linkByName('Sign in')?.getAttribute('href')).toBe(`/auth/login?returnTo=${returnTo}`);
  });

  it('has one h1 while it loads', async () => {
    await open('complete', { hang: true });
    expect(h1()).toEqual(['Site report']);
    expect(pageText()).toContain('Loading...');
    expect(publicFrame()).toBe(true);
  });

  it.each([
    ['discovering', 'A site scan runs. The report shows here when it is complete.'],
    ['awaiting_curation', 'A site scan runs. The report shows here when it is complete.'],
    [null, 'This site has no report yet.'],
  ] as const)('without a report (%s) says so, with no button', async (status, text) => {
    await open(status);
    expect(pageText()).toContain(text);
    expect(parts()).toEqual([]);
    expect(document.querySelectorAll('button')).toHaveLength(0);
  });

  it('after a failed first scan shows the reason and no report', async () => {
    await open('failed');
    expect(pageText()).toContain('The crawl stopped.');
    expect(pageText()).not.toContain('no report yet');
    expect(parts()).toEqual([]);
  });

  it('nests the headings of each part under its h2', async () => {
    view.real = true;
    // The screenshot of the homepage listens for the capture.
    vi.stubGlobal(
      'EventSource',
      class {
        close() {}
      },
    );
    await open('complete', {
      routes: {
        [`/api/site-analyses/${RUN}/issues`]: { body: { issues: [issue('Alt text')] } },
        [`/api/domains/${DOMAIN}/issues-trend`]: { body: { series: [] } },
      },
    });
    const found = headings();
    const texts = found.map(([, text]) => text);
    expect(texts).toContain('Issues found - 1');
    expect(texts).toContain('Lowest scores first');
    expect(new Set(texts).size).toBe(texts.length);
    found.slice(1).forEach(([level], index) => {
      expect(level).toBeGreaterThan(1);
      expect(level - found[index][0]).toBeLessThanOrEqual(1);
    });
    expect(found.filter(([level]) => level === 2)).toHaveLength(4);
  });
});
