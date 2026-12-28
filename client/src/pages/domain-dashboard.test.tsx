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
import DomainDashboardPage from './domain-dashboard';
import {
  lastComplete,
  linkByName,
  OLD,
  pageRow,
  parts,
  run,
  RUN,
  siteAnswer,
  type RunStatus,
} from './site/test-utils';

const auth = vi.hoisted(() => ({ user: null as { plan: string; role: string } | null }));
vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({ ...auth, isAdmin: false, account: null, isLoading: false }),
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));

const marker = vi.hoisted(
  () => (name: string) =>
    function Marker() {
      return <div data-part={name} />;
    },
);
vi.mock('@/components/header', () => ({ Header: marker('header') }));
vi.mock('@/components/footer', () => ({ Footer: marker('footer') }));
vi.mock('@/components/site-analysis-delta-card', () => ({
  SiteAnalysisDeltaCard: marker('delta'),
}));
vi.mock('@/components/domain-score-history-chart', () => ({
  DomainScoreHistoryChart: marker('history'),
}));
vi.mock('@/components/domain-fix-files-card', () => ({ DomainFixFilesCard: marker('fix-files') }));
vi.mock('@/components/domain-issues-trend', () => ({ DomainIssuesTrend: marker('trend') }));
vi.mock('@/components/ranked-pages-table', () => ({ RankedPagesTable: marker('pages') }));
vi.mock('@/components/section-grades', () => ({ SectionGrades: marker('grades') }));
vi.mock('@/components/report-header', () => ({ ReportHeader: marker('report') }));
vi.mock('@/components/domain-issues-section', async () => {
  const { useHelpPanel } = await import('@/components/ui/help-panel');
  return {
    DomainIssuesSection: ({ readOnly }: { readOnly?: boolean }) => {
      const { openHelp } = useHelpPanel();
      return (
        <button type="button" data-part="issues" onClick={() => openHelp('issue-topic')}>
          {readOnly ? 'Help, read only' : 'Help'}
        </button>
      );
    },
  };
});

async function open(
  status: RunStatus,
  { answer, routes }: { answer?: Record<string, unknown>; routes?: Routes } = {},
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
  window.history.pushState({}, '', `/domains/${DOMAIN}?ref=mail`);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  await render(
    <QueryClientProvider client={client}>
      <Switch>
        <Route path="/domains/:id" component={DomainDashboardPage} />
        <Route>
          <p>ANOTHER PAGE</p>
        </Route>
      </Switch>
    </QueryClientProvider>,
  );
  return { requests: () => requestedPaths(fetch) };
}

const REPORT = [
  'header',
  'report',
  'issues',
  'trend',
  'pages',
  'grades',
  'delta',
  'history',
  'footer',
];

afterEach(() => {
  cleanup();
  auth.user = null;
});

describe('a request of the public report that fails', () => {
  it('the site: says so, and "Try again" opens the report', async () => {
    const down = { status: 500, body: { message: 'Down' } };
    const routes: Routes = { [`/api/domains/${DOMAIN}`]: down };
    await open('complete', { routes });
    expect(pageText()).toContain('Could not load this site');
    expect(pageText()).not.toContain('Site not found');
    expect(parts()).toEqual([]);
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

describe('the report of a site for people who do not own it', () => {
  it.each([null, { plan: 'pro', role: 'user' }])('is there to read for %o', async (user) => {
    auth.user = user;
    const { requests } = await open('complete');
    expect(parts()).toEqual(REPORT);
    expect(document.querySelector('h1')?.textContent).toBe('example.com');
    expect(pageText()).toContain('Help, read only');
    // The routes of the other parts answer only the owner.
    expect(requests().filter((path) => /ai-visibility|ai-bots|search-console/.test(path))).toEqual(
      [],
    );
  });

  it('has Share as its only action', async () => {
    await open('complete');
    expect(buttonByName('Share site health report')).toBeDefined();
    expect(buttonByName('Download PDF')).toBeUndefined();
    expect(document.querySelector('[data-testid="button-rerun-site-analysis"]')).toBeNull();
    expect(pageText()).not.toMatch(/Verify|Delete|Scan again/);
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
      `/dashboard/domains/${DOMAIN}?ref=mail`,
    );
  });

  it('says when the site is not there, and asks a signed-out person to sign in', async () => {
    await open(null, { routes: { [`/api/domains/${DOMAIN}`]: notFound } });
    expect(pageText()).toContain('Site not found');
    cleanup();
    const signedOut = { status: 401, body: { message: 'Not signed in' } };
    await open(null, { routes: { [`/api/domains/${DOMAIN}`]: signedOut } });
    expect(linkByName('Sign in')?.getAttribute('href')).toBe(
      `/auth/login?returnTo=%2Fdomains%2F${DOMAIN}`,
    );
  });
});
