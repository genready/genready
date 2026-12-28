// @vitest-environment jsdom
import { act, cloneElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Route, Router } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import { ApiError } from '@/lib/queryClient';
import {
  buttonByName,
  cleanup,
  click,
  ok,
  pageText,
  render,
  settle,
  stubFetch,
  type Routes,
} from '../components/search-console/test-utils';
import {
  BASE,
  COUNTRIES,
  csrf,
  DOMAIN,
  draft,
  field,
  notSetUp,
  overview,
  profile,
  setValue,
} from '../components/ai-visibility/test-fixtures';

vi.mock('recharts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('recharts')>()),
  ResponsiveContainer: ({ children }: { children: ReactElement }) =>
    cloneElement(children, { width: 800, height: 240 } as never),
}));
const auth = { user: { plan: 'pro', role: 'user' }, isAdmin: false, isLoading: false };
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => auth }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));

// The parts around the sections are markers: these tests are about their places.
const part = (name: string) =>
  function Part() {
    return <div data-part={name} />;
  };
vi.mock('@/components/header', () => ({ Header: () => null }));
vi.mock('@/components/footer', () => ({ Footer: () => null }));
vi.mock('../components/domain-site-menu', () => ({ DomainSiteMenu: () => null }));
vi.mock('../components/domain-pdf-download-dialog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../components/domain-pdf-download-dialog')>()),
  DomainPdfDownloadDialog: ({ open }: { open: boolean }) =>
    open ? <div data-testid="pdf-dialog" /> : null,
}));
vi.mock('../components/search-console/google-search-section', () => ({
  GoogleSearchSection: part('google'),
}));
vi.mock('../components/ai-bots/ai-bots-section', () => ({
  AiBotsSection: ({ hasIssues }: { hasIssues: boolean }) => (
    <div data-part="ai-bots" data-has-issues={hasIssues} />
  ),
}));
vi.mock('../components/site-analysis-runner-panel', () => ({
  SiteAnalysisRunnerPanel: part('runner'),
}));
vi.mock('../components/domain-fix-files-card', () => ({ DomainFixFilesCard: part('fix-files') }));
vi.mock('../components/site-analysis-delta-card', () => ({
  SiteAnalysisDeltaCard: part('delta'),
}));
vi.mock('../components/domain-score-history-chart', () => ({
  DomainScoreHistoryChart: part('history'),
}));
vi.mock('../components/domain-issues-trend', () => ({ DomainIssuesTrend: part('trend') }));
vi.mock('../components/report-header', async () => {
  const { useHelpPanel } = await import('@/components/ui/help-panel');
  return {
    ReportHeader: ({ extraActions }: { extraActions?: ReactNode }) => {
      const { openHelp } = useHelpPanel();
      return (
        <>
          <button type="button" data-part="report" onClick={() => openHelp('header-topic')}>
            Help in the header
          </button>
          {extraActions}
        </>
      );
    },
  };
});
vi.mock('../components/domain-issues-section', async () => {
  const { useHelpPanel } = await import('@/components/ui/help-panel');
  return {
    DomainIssuesSection: () => {
      const { openHelp } = useHelpPanel();
      return (
        <button type="button" data-part="issues" onClick={() => openHelp('issue-topic')}>
          Help in the issues
        </button>
      );
    },
  };
});

const { DashboardContext } = await import('@/contexts/dashboard-context');
const { default: DomainDashboardPage } = await import('./domain-dashboard');

type Status = 'analyzing' | 'complete' | 'failed' | null;
const KEY = ['domain', DOMAIN];
const RUN = '66666666-6666-4666-8666-666666666666';

const analysis = (status: Status) =>
  status && {
    id: RUN,
    status,
    completedAt: status === 'complete' ? '2026-12-15T10:00:00Z' : null,
    aggregateScores: {},
    siteChecks: null,
    errorMessage: status === 'failed' ? 'The crawl stopped.' : null,
  };
const domainData = (status: Status, isOwner = true, pausedAt: string | null = null) => ({
  domain: {
    id: DOMAIN,
    hostname: 'example.com',
    verificationStatus: 'verified',
    clientName: null,
    pausedAt,
  },
  isOwner,
  latestSiteAnalysis: analysis(status),
});

async function show(
  status: Status,
  routes: Routes = {},
  isOwner = true,
  pausedAt: string | null = null,
) {
  stubFetch({
    ...csrf,
    [COUNTRIES]: ok(['BG', 'US']),
    [BASE]: ok(overview()),
    [`${BASE}/prompts`]: ok(profile()),
    ...routes,
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  const put = (next: Status) => {
    client.setQueryData(KEY, domainData(next, isOwner, pausedAt));
    client.setQueryData(['site-analysis', RUN], { siteAnalysis: analysis(next), pages: [] });
  };
  put(status);
  const { hook } = memoryLocation({ path: `/domains/${DOMAIN}` });
  const page: ReactNode = (
    <QueryClientProvider client={client}>
      <Router hook={hook}>
        {/* The owner reads the site in the app, a link viewer at the public address. */}
        <DashboardContext.Provider value={{ insideDashboard: isOwner }}>
          <Route path="/domains/:id" component={DomainDashboardPage} />
        </DashboardContext.Provider>
      </Router>
    </QueryClientProvider>
  );
  await render(page);
  const setStatus = async (next: Status) => {
    await act(async () => put(next));
    await settle();
  };
  return { client, setStatus };
}

const section = () => document.querySelector('[aria-labelledby="ai-visibility-heading"]');
const dialog = () => document.querySelector('[role="dialog"]');
/** The parts of the page from top to bottom. */
const order = () =>
  [...document.querySelectorAll('[data-part], [aria-labelledby="ai-visibility-heading"]')].map(
    (el) => el.getAttribute('data-part') ?? 'ai-visibility',
  );

afterEach(() => {
  cleanup();
  auth.user.plan = 'pro';
});

describe('DomainDashboardPage: the PDF button', () => {
  const PDF = `/api/site-analyses/${RUN}/pdf`;
  /** Press the button. Returns whether the PDF was requested and whether the dialog is open. */
  const press = async (plan: string) => {
    auth.user.plan = plan;
    await show('complete');
    const fetched = vi.fn(globalThis.fetch);
    vi.stubGlobal('fetch', fetched);
    await click(buttonByName('Download PDF'));
    return {
      requested: fetched.mock.calls.some(([url]) => String(url) === PDF),
      asked: document.querySelector('[data-testid="pdf-dialog"]') !== null,
    };
  };

  it.each(['pro3', 'selfhost'])('on %s, one click starts the download', async (plan) => {
    expect(await press(plan)).toEqual({ requested: true, asked: false });
  });

  it('on an agency plan, it first asks for the client', async () => {
    expect(await press('agency10')).toEqual({ requested: false, asked: true });
  });

  it('on a free plan, it does neither', async () => {
    expect(await press('free')).toEqual({ requested: false, asked: false });
  });
});

describe('DomainDashboardPage: the search sections keep their place', () => {
  it('the dialog and its edits stay when the site analysis completes, fails or starts', async () => {
    const { setStatus } = await show('analyzing');
    await click(buttonByName('Edit prompts'));
    await click(buttonByName('Edit prompt: How do I check page 1?'));
    await setValue(field('Prompt'), 'My unsaved words');
    const before = { section: section(), dialog: dialog(), field: field('Prompt') };
    for (const next of ['complete', 'analyzing', 'failed', 'complete'] as const) {
      await setStatus(next);
      expect(section()).toBe(before.section);
      expect(dialog()).toBe(before.dialog);
      expect(field('Prompt')).toBe(before.field);
      expect(field('Prompt').value).toBe('My unsaved words');
    }
  });

  it('the wait for the suggestions goes on when the site analysis completes', async () => {
    const { setStatus } = await show('analyzing', { [BASE]: ok(notSetUp()) });
    let answer: (r: Response) => void = () => undefined;
    const fetched = globalThis.fetch;
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) =>
      String(input).endsWith('/setup')
        ? new Promise<Response>((resolve) => (answer = resolve))
        : fetched(input, init),
    );
    await click(buttonByName('Set up tracking'));
    await click(buttonByName('Suggest prompts'));
    await setStatus('complete');
    expect(pageText()).toContain('This can take up to 2 minutes.');
    await act(async () => answer(new Response(JSON.stringify(ok(draft(18)).body))));
    await settle();
    expect(pageText()).toContain('18 of 25 prompts');
  });

  it('a refetch of the site that fails for a moment keeps the page', async () => {
    const { client } = await show('complete');
    await click(buttonByName('Edit prompts'));
    const before = dialog();
    const refetchWith = async (error: Error) => {
      const queryFn = () => Promise.reject(error);
      await act(async () => {
        await client.fetchQuery({ queryKey: KEY, queryFn, staleTime: 0 }).catch(() => undefined);
      });
      await settle();
    };
    await refetchWith(new ApiError(503, {}, 'down'));
    expect(dialog()).toBe(before);
    await refetchWith(new ApiError(404, {}, 'gone'));
    expect(pageText()).toContain('Site not found');
  });

  it.each([
    [
      'complete',
      [
        'report',
        'ai-visibility',
        'google',
        'ai-bots',
        'issues',
        'fix-files',
        'delta',
        'history',
        'trend',
      ],
    ],
    ['analyzing', ['runner', 'ai-visibility', 'google', 'ai-bots']],
    ['failed', ['ai-visibility', 'google', 'ai-bots']],
    [null, ['ai-visibility', 'google', 'ai-bots']],
  ] as const)('the visual order with the status %s', async (status, expected) => {
    await show(status);
    expect(order()).toEqual(expected);
    const at = (text: string) => pageText().indexOf(text);
    if (status === 'failed') {
      expect(at('Last analysis failed')).toBeGreaterThan(-1);
      expect(at('Last analysis failed')).toBeLessThan(at('AI visibility'));
    }
    if (status === null) {
      expect(at('Start your first site analysis')).toBeGreaterThan(-1);
      expect(at('Start your first site analysis')).toBeLessThan(at('AI visibility'));
    }
  });

  it('tells the bot section if the page has a list of issues to jump to', async () => {
    const issue = { metric: 'Page Title', affectedPageCount: 1, confidence: 'exact' };
    const hasIssues = () =>
      document.querySelector('[data-part="ai-bots"]')?.getAttribute('data-has-issues');
    await show('complete', { [`/api/site-analyses/${RUN}/issues`]: { body: { issues: [issue] } } });
    expect(hasIssues()).toBe('true');
    cleanup();
    await show('complete', { [`/api/site-analyses/${RUN}/issues`]: { body: { issues: [] } } });
    expect(hasIssues()).toBe('false');
    cleanup();
    await show('analyzing');
    expect(hasIssues()).toBe('false');
  });

  it('a link viewer sees the report without the sections', async () => {
    await show('complete', {}, false);
    expect(order()).toEqual(['report', 'issues', 'delta', 'history', 'trend']);
  });

  it('a paused site shows the notice and starts no site analysis from the page', async () => {
    await show('complete', {}, true, '2026-12-01T00:00:00.000Z');
    expect(pageText()).toContain('This site is paused.');
    const rerun = document.querySelector<HTMLButtonElement>(
      '[data-testid="button-rerun-site-analysis"]',
    );
    expect(rerun?.disabled).toBe(true);
  });

  it('a paused site with no analysis has no run button', async () => {
    await show(null, {}, true, '2026-12-01T00:00:00.000Z');
    expect(pageText()).toContain('This site is paused.');
    expect(buttonByName('Run site analysis')?.disabled).toBe(true);
  });

  it('an active site has no notice', async () => {
    await show('complete');
    expect(pageText()).not.toContain('This site is paused.');
  });

  it('the help panel opens from the report header and from the issues', async () => {
    await show('complete');
    for (const name of ['Help in the header', 'Help in the issues']) {
      await click(buttonByName(name));
      expect(dialog()).not.toBeNull();
      await click(buttonByName('Close help panel'));
      expect(dialog()).toBeNull();
    }
  });
});

describe('DomainDashboardPage: after a run in which every page failed', () => {
  const OLD = '77777777-7777-4777-8777-777777777777';
  const issue = { metric: 'Page Title', affectedPageCount: 1, confidence: 'exact' };
  const lastComplete = { ...analysis('complete'), id: OLD, completedAt: '2026-12-08T12:00:00Z' };
  const nextAvailable = new Date(Date.now() + 5 * 24 * 3600 * 1000);
  const refusal = { error: 'weekly_cap_reached', nextAvailable: nextAvailable.toISOString() };

  const showFailed = async (over: Record<string, unknown>, isOwner = true) => {
    const { client } = await show(
      'failed',
      { [`/api/site-analyses/${OLD}/issues`]: { body: { issues: [issue] } } },
      isOwner,
    );
    await act(async () => {
      client.setQueryData(['site-analysis', OLD], { siteAnalysis: lastComplete, pages: [] });
      client.setQueryData(KEY, { ...domainData('failed', isOwner), ...over });
    });
    await settle();
  };
  const at = (text: string) => pageText().indexOf(text);
  const day = (date: Date) => date.toLocaleDateString(undefined, { month: 'long', day: 'numeric' });

  it('shows the last complete report below the reason, and names its date', async () => {
    await showFailed({ lastCompleteSiteAnalysis: lastComplete, nextRunRefusal: refusal });
    expect(order()).toEqual([
      'report',
      'ai-visibility',
      'google',
      'ai-bots',
      'issues',
      'fix-files',
      'delta',
      'history',
      'trend',
    ]);
    expect(at('Last analysis failed')).toBeGreaterThan(-1);
    expect(at('Last analysis failed')).toBeLessThan(at('Help in the header'));
    expect(pageText()).toContain(
      `The report below is from ${day(new Date(lastComplete.completedAt))}.`,
    );
    expect(document.querySelector('[data-has-issues]')?.getAttribute('data-has-issues')).toBe(
      'true',
    );
  });

  it('downloads the PDF of the report that it shows', async () => {
    await showFailed({ lastCompleteSiteAnalysis: lastComplete, nextRunRefusal: refusal });
    const fetched = vi.fn(globalThis.fetch);
    vi.stubGlobal('fetch', fetched);
    await click(buttonByName('Download PDF'));
    expect(fetched.mock.calls.map(([url]) => String(url))).toContain(
      `/api/site-analyses/${OLD}/pdf`,
    );
  });

  it('names the day of the next run, and offers none before it', async () => {
    await showFailed({ lastCompleteSiteAnalysis: null, nextRunRefusal: refusal });
    expect(pageText()).toContain(
      `Your plan includes one analysis per site each week. You can run the next one on ${day(nextAvailable)}.`,
    );
    expect(buttonByName('Retry')).toBeUndefined();
    expect(document.querySelector('[data-testid="button-rerun-site-analysis"]')).toBeNull();
    expect(pageText()).not.toContain('The report below');
  });

  it('offers a new run when the limit allows it', async () => {
    await showFailed({ lastCompleteSiteAnalysis: null, nextRunRefusal: null });
    expect(buttonByName('Retry')).toBeDefined();
    expect(pageText()).not.toContain('Your plan includes');
  });

  it('shows a link viewer the report, without a word about the plan', async () => {
    await showFailed({ lastCompleteSiteAnalysis: lastComplete, nextRunRefusal: null }, false);
    expect(order()).toEqual(['report', 'issues', 'delta', 'history', 'trend']);
    expect(buttonByName('Retry')).toBeUndefined();
  });

  it('asks the server for the last report when the run fails while the page is open', async () => {
    const { client } = await show('analyzing', {
      [`/api/domains/${DOMAIN}`]: {
        body: {
          ...domainData('failed'),
          lastCompleteSiteAnalysis: lastComplete,
          nextRunRefusal: refusal,
        },
      },
      [`/api/site-analyses/${OLD}`]: { body: { siteAnalysis: lastComplete, pages: [] } },
    });
    await act(async () => {
      client.setQueryData(['site-analysis', RUN], { siteAnalysis: analysis('failed'), pages: [] });
    });
    await settle();
    expect(order()[0]).toBe('report');
    expect(buttonByName('Retry')).toBeUndefined();
  });
});
