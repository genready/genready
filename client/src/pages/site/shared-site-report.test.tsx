// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { Route, Switch } from 'wouter';
import { navigate } from 'wouter/use-browser-location';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buttonByName,
  cleanup,
  click,
  notFound,
  pageText,
  render,
  requestedPaths,
  settle,
  stubFetch,
  type Routes,
} from '@/components/search-console/test-utils';
import { DOMAIN } from '@/components/ai-visibility/test-fixtures';
import { mdSiteFix } from '@shared/content/markdownForAgents';
import { renderToString } from 'react-dom/server';
import { AiAccessMap } from '@/components/ai-access-map';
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
  useAuth: () => ({ ...auth, isAdmin: false, account: null }),
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));

// Each part of the report is a marker with its name. With `view.real` it is the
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
    scan,
  }: {
    answer?: Record<string, unknown>;
    routes?: Routes;
    hang?: boolean;
    scan?: Record<string, unknown>;
  } = {},
) {
  const pages = ['/', '/docs/a', '/docs/b', '/docs/c'].map((path) => pageRow(path, 80));
  const detail = { siteAnalysis: run(status, scan), pages };
  const fetch = stubFetch({
    [`/api/domains/${DOMAIN}`]: {
      body: siteAnswer(status, { answer: { isOwner: false, ...answer }, scan }),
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
  'delta',
  'history',
  'issues',
  'trend',
  'pages',
  'grades',
  'ai-access',
  'llms',
  'standards',
  'schema',
];
/** A request to scan, and words about the sites of the reader. */
const NOT_FOR_A_READER =
  /Scan the site|Scan again|Run a new analysis|Scan the page again|Run the same kind|your sites|start a new analysis|try again/i;

const blocked = { bot: 'GPTBot', purpose: 'training', fullyBlocked: true, blockedSections: [] };
const CHECKS = {
  aiAccess: { robotsFound: true, bots: [blocked], firewallBlockedPages: 0 },
  llmsTxt: { present: false, status: 'fail' },
  agentStandards: {
    detectedCount: 0,
    totalCount: 1,
    standards: [
      {
        key: 'markdownForAgents',
        label: 'Markdown for agents',
        detected: false,
        fix: mdSiteFix({ state: 'none' }),
        coverage: {
          checkedPages: 8,
          servedPages: 0,
          unknownPages: 0,
          viaAlternatePages: 0,
          failingPages: [],
          failingPagesTotal: 0,
          varyMissingPages: [],
          varyMissingTotal: 0,
          medianSavingsPct: null,
        },
      },
    ],
  },
  schemaConsistency: { gaps: [] },
};

/** One issue, and a change card, a history and a trend for this many runs. */
function history(runs: 1 | 2): Routes {
  const date = (i: number) => `2026-12-0${i + 1}T10:00:00Z`;
  const point = (i: number) => ({ siteAnalysisId: `run-${i}`, completedAt: date(i) });
  const points = Array.from({ length: runs }, (_, i) => point(i));
  const score = { previous: 80, current: 82, delta: 2 };
  const delta = {
    aggregate: { overall: score, content: score, crawlability: score },
    pages: { improved: [], regressed: [], added: [], removed: [], unchanged: 3 },
    issues: { comparable: true, resolved: [], newlyRaised: [] },
  };
  return {
    [`/api/site-analyses/${RUN}/issues`]: { body: { issues: [issue('Alt text')] } },
    [`/api/site-analyses/${RUN}/delta`]: { body: { delta: runs > 1 ? delta : null } },
    [`/api/domains/${DOMAIN}/score-history`]: {
      body: { series: points.map((p) => ({ ...p, overall: 80, content: 80, crawlability: 80 })) },
    },
    [`/api/domains/${DOMAIN}/issues-trend`]: {
      body: {
        series: points.map((p, i) => ({
          ...p,
          totalIssues: 1 + i * 2,
          byMetric: { 'Alt text': 1 + i * 2 },
          extrapolated: false,
        })),
      },
    },
  };
}

/** The components themselves, with what they need from a browser. */
function showRealParts() {
  view.real = true;
  // The screenshot of the homepage listens for the capture, and a chart measures itself.
  vi.stubGlobal(
    'EventSource',
    class {
      close() {}
    },
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
}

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
    const fetch = stubFetch({
      [`/api/domains/${DOMAIN}`]: { body: siteAnswer('complete', { answer: { isOwner: false } }) },
    });
    const answer = fetch.getMockImplementation()!;
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    fetch.mockImplementation(async (...args) => {
      await held;
      return answer(...args);
    });
    await click(buttonByName('Try again'));
    // The frame stays while the request runs again.
    expect(pageText()).toContain('Loading...');
    expect(publicFrame()).toBe(true);
    release();
    await settle();
    expect(parts()).toContain('issues');
  });

  it('another site opens without the frame, also after "Try again" on the first one', async () => {
    const down = { status: 500, body: { message: 'Down' } };
    await open('complete', { routes: { [`/api/domains/${DOMAIN}`]: down } });
    await click(buttonByName('Try again'));
    expect(publicFrame()).toBe(true);
    stubFetch({}).mockImplementation(() => new Promise<Response>(() => {}));
    act(() => navigate('/domains/99999999-9999-4999-8999-999999999999'));
    await settle();
    expect(pageText()).toBe('Loading...');
    expect(publicFrame()).toBe(false);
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

  it.each(['awaiting_curation', 'analyzing'] as const)(
    'keeps the last report while a new scan is not complete: %s',
    async (status) => {
      await open(status, { answer: { lastCompleteSiteAnalysis: lastComplete } });
      expect(parts()).toEqual(REPORT);
      expect(pageText()).toContain('A new scan is not complete yet.');
      expect(pageText()).not.toContain('The report shows here when it is complete.');
      expect(pageText()).not.toMatch(NOT_FOR_A_READER);
    },
  );

  it('after a failed scan shows the last report, without a word about the plan', async () => {
    await open('failed', {
      answer: { lastCompleteSiteAnalysis: lastComplete, nextRunRefusal: null },
    });
    expect(pageText()).toContain('Last site scan failed');
    expect(parts()).toEqual(REPORT);
    expect(buttonByName('Retry')).toBeUndefined();
  });

  // Stored failure texts of the server. They ask the owner to act, or show an exception.
  it.each([
    'This analysis was interrupted by a server restart. Please start a new analysis.',
    'Discovery was interrupted by a server restart before it could finish. Please try again.',
    'robots.txt does not allow us to read this site. Allow GenReadyBot in robots.txt and scan again.',
    'Auto-curation matched no pages. Check your include and exclude patterns.',
    'connect ECONNREFUSED 10.0.0.1:5432',
  ])('after a failed scan keeps the stored text from a reader: %s', async (errorMessage) => {
    for (const answer of [{ lastCompleteSiteAnalysis: lastComplete }, {}]) {
      await open('failed', { answer, scan: { errorMessage } });
      expect(pageText()).toContain('Last site scan failed');
      expect(pageText()).toContain('The newest site scan did not finish.');
      expect(pageText()).not.toContain(errorMessage);
      expect(pageText()).not.toMatch(NOT_FOR_A_READER);
      cleanup();
    }
  });

  it('sends the owner to the site in the app, with the query', async () => {
    await open('complete', { answer: { isOwner: true } });
    expect(window.location.pathname + window.location.search).toBe(
      `/dashboard/domains/${DOMAIN}?ref=mail&q=a%2520b`,
    );
  });

  // The server answers 401 to every person without a session, so this reader is signed in.
  it('says when the site is not there, and offers the sites of the reader', async () => {
    await open(null, { routes: { [`/api/domains/${DOMAIN}`]: notFound } });
    expect(h1()).toEqual(['Site not found']);
    expect(publicFrame()).toBe(true);
    expect(linkByName('Back to your sites')?.getAttribute('href')).toBe('/dashboard/domains');
  });

  it('asks a signed-out person to sign in, and comes back with the same query', async () => {
    const signedOut = { status: 401, body: { message: 'Not signed in' } };
    await open(null, { routes: { [`/api/domains/${DOMAIN}`]: signedOut } });
    expect(h1()).toEqual(['Sign in to see this site']);
    expect(publicFrame()).toBe(true);
    const returnTo = encodeURIComponent(`/domains/${DOMAIN}?ref=mail&q=a%2520b`);
    expect(linkByName('Sign in')?.getAttribute('href')).toBe(`/auth/login?returnTo=${returnTo}`);
  });

  it('while it loads shows only that: an owner goes on to the app, not to this frame', async () => {
    await open('complete', { hang: true });
    expect(pageText()).toBe('Loading...');
    expect(byId('public-header')).toBeNull();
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

  it('after a failed first scan says so and shows no report', async () => {
    await open('failed');
    expect(pageText()).toContain('The newest site scan did not finish.');
    expect(pageText()).not.toContain('no report yet');
    expect(parts()).toEqual([]);
  });

  it('nests the headings of each part under its h2', async () => {
    showRealParts();
    await open('complete', { routes: history(2) });
    const found = headings();
    const texts = found.map(([, text]) => text);
    expect(texts).toEqual(
      expect.arrayContaining([
        'Change vs. previous run',
        'Score History',
        'Issues found - 1',
        'Issue trends',
        'Lowest scores first',
      ]),
    );
    expect(new Set(texts).size).toBe(texts.length);
    found.slice(1).forEach(([level], index) => {
      expect(level).toBeGreaterThan(1);
      expect(level - found[index][0]).toBeLessThanOrEqual(1);
    });
    expect(found.filter(([level]) => level === 2)).toHaveLength(4);
  });

  it('shows no empty trend or history, no request to scan and no way to own sites', async () => {
    showRealParts();
    await open('complete', { routes: history(1) });
    expect(pageText()).not.toMatch(/Score History|Issue trends|Change vs|compare with/);
    expect(pageText()).not.toMatch(NOT_FOR_A_READER);
    expect(pageText()).toContain('This report does not have this check.');
    expect(document.querySelector('a[href^="/dashboard"]')).toBeNull();
  });

  it('words the trend for a reader, with no request to scan', async () => {
    showRealParts();
    await open('complete', { routes: history(2), scan: { siteChecks: CHECKS } });
    expect(pageText()).toContain('2 more issues than the run before');
    expect(pageText()).not.toMatch(NOT_FOR_A_READER);
  });

  it('keeps the findings and the advice about the site, also where they say "your"', async () => {
    showRealParts();
    const llmsTxt = {
      present: true,
      status: 'warn',
      listedCount: 2,
      matchedCount: 2,
      topPagesMissing: [],
      staleEntries: [],
      conformance: { level: 'malformed', findings: [{ code: 'h1', message: 'No H1 heading.' }] },
      discovery: { describedByLink: false },
    };
    await open('complete', { scan: { siteChecks: { ...CHECKS, llmsTxt } } });
    expect(pageText()).toContain('No H1 heading.');
    expect(pageText()).toContain('the address of your llms.txt');
    expect(pageText()).toContain(mdSiteFix({ state: 'none' }));
    expect(pageText()).toContain('citing your pages');
    cleanup();
    showRealParts();
    await open('complete', { scan: { siteChecks: CHECKS } });
    expect(pageText()).toContain('so do this last.');
  });
});

// The same components show the site to its owner.
describe('a check that the report does not have', () => {
  it('asks the owner for a new scan', () => {
    view.real = true;
    expect(renderToString(<AiAccessMap check={undefined} />)).toContain(
      'Scan the site again to get this check.',
    );
  });
});
