// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { ApiError } from '@/lib/queryClient';
import {
  buttonByName,
  cleanup,
  click,
  disabled,
  notFound,
  ok,
  pageText,
  settle,
} from '@/components/search-console/test-utils';
import { BASE, DOMAIN, overview, snapshot } from '@/components/ai-visibility/test-fixtures';
import { botView, cloudflareDisabled, VIEW } from '@/components/ai-bots/test-fixtures';
import { h1, linkByName, openSite, parts, RUN, SITE } from './test-utils';

const auth = vi.hoisted(() => ({ user: { plan: 'pro', role: 'user' } }));
const toast = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({ ...auth, isAdmin: false, account: null, isLoading: false }),
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));

// The components of the parts are markers: these tests are about which part shows what.
const marker = vi.hoisted(
  () => (name: string) =>
    function Marker() {
      return <div data-part={name} />;
    },
);
vi.mock('@/components/ai-visibility/ai-visibility-section', () => ({
  AiVisibilitySection: marker('visibility'),
}));
vi.mock('@/components/search-console/google-search-section', async (original) => ({
  ...(await original<object>()),
  GoogleSearchSection: marker('google'),
}));
vi.mock('@/components/ai-bots/ai-bots-section', async () => {
  const { useCloudflareCallback } = await import('@/hooks/use-ai-bots');
  return {
    AiBotsSection: ({ issuesHref }: { issuesHref?: string }) => {
      useCloudflareCallback();
      return <div data-part="bots" data-issues-href={issuesHref} />;
    },
  };
});
vi.mock('@/components/report-header', () => ({ ReportHeader: marker('report') }));
vi.mock('@/components/site-analysis-runner-panel', () => ({
  SiteAnalysisRunnerPanel: marker('runner'),
}));
vi.mock('./part-summaries', () => ({ PartSummaries: marker('summaries') }));
vi.mock('@/components/site-analysis-delta-card', () => ({
  SiteAnalysisDeltaCard: marker('delta'),
}));
vi.mock('@/components/domain-score-history-chart', () => ({
  DomainScoreHistoryChart: marker('history'),
}));
vi.mock('@/components/domain-issues-section', () => ({ DomainIssuesSection: marker('issues') }));
vi.mock('@/components/domain-fix-files-card', () => ({ DomainFixFilesCard: marker('fix-files') }));
vi.mock('@/components/domain-issues-trend', () => ({ DomainIssuesTrend: marker('trend') }));
vi.mock('@/components/ranked-pages-table', () => ({ RankedPagesTable: marker('pages') }));
vi.mock('@/components/section-grades', () => ({ SectionGrades: marker('grades') }));
vi.mock('@/components/ai-access-map', () => ({ AiAccessMap: marker('access') }));
vi.mock('@/components/llms-coverage-card', () => ({ LlmsCoverageCard: marker('llms') }));
vi.mock('@/components/agent-standards-card', () => ({ AgentStandardsCard: marker('standards') }));
vi.mock('@/components/schema-consistency-card', () => ({
  SchemaConsistencyCard: marker('schema'),
}));

const DETAIL = `/api/site-analyses/${RUN}`;
const PARTS_ON = {
  [BASE]: ok(overview()),
  [VIEW]: ok(botView()),
  '/api/search-console/connections': ok([]),
};
/** A run with one page, for the parts that show the pages. */
const withPages = {
  ...PARTS_ON,
  [DETAIL]: {
    body: {
      siteAnalysis: { id: RUN, status: 'complete', completedAt: '2026-12-15T10:00:00Z' },
      pages: [{ id: 'p1', url: 'https://example.com/', pageType: 'homepage', status: 'complete' }],
    },
  },
};
const scanButton = () =>
  document.querySelector<HTMLButtonElement>('[data-testid="button-rerun-site-analysis"]');
const progressLine = () => document.querySelector('[data-testid="site-scan-line"]');

beforeEach(() => {
  auth.user.plan = 'pro';
  document.title = 'GenReady';
});
afterEach(cleanup);

describe('each part of a site', () => {
  it.each([
    ['', 'example.com', ['report', 'summaries', 'delta', 'history']],
    ['/visibility', 'AI visibility', ['visibility']],
    ['/search', 'Google Search', ['google']],
    ['/bots', 'AI bot visits', ['bots']],
    ['/issues', 'Issues and fixes', ['issues', 'fix-files', 'trend']],
    ['/pages', 'Pages', ['pages', 'grades']],
    ['/agent-readiness', 'Agent readiness', ['access', 'llms', 'standards', 'schema']],
    ['/settings', 'Site settings', []],
    ['/Issues/', 'Issues and fixes', ['issues', 'fix-files', 'trend']],
  ])('%s has its own title and its own components', async (at, title, expected) => {
    await openSite({ at, routes: withPages });
    expect(h1()).toEqual([title]);
    expect(parts()).toEqual(expected);
    expect(pageText()).toContain('example.com');
  });

  it.each(['/nope', '/overview'])('%s is not an address', async (at) => {
    await openSite({ at });
    expect(pageText()).not.toContain('example.com');
    expect(parts()).toEqual([]);
  });

  it('names the part and the site in the title of the window, and gives the old title back', async () => {
    const { go } = await openSite({ at: '/issues' });
    expect(document.title).toBe('Issues and fixes - example.com - GenReady');
    await go('');
    expect(document.title).toBe('Overview - example.com - GenReady');
    await act(async () => window.history.pushState({}, '', '/elsewhere'));
    await settle();
    expect(document.title).toBe('GenReady');
  });

  it('loads the pages of the scan only for the parts that show them', async () => {
    const { requests, go } = await openSite({ at: '/visibility', routes: PARTS_ON });
    const ofTheScan = () => requests().filter((path) => path.startsWith('/api/site-analyses/'));
    expect(ofTheScan()).toEqual([]);
    for (const at of ['/search', '/bots', '/agent-readiness', '/settings']) await go(at);
    expect(ofTheScan()).toEqual([]);
    await go('/pages');
    expect(ofTheScan()).toEqual([DETAIL]);
  });

  it('asks for the site and for the issues once, also after a change of the part', async () => {
    const { requests, go } = await openSite({ at: '/issues', routes: PARTS_ON });
    await go('/settings');
    await go('/issues');
    const count = (path: string) => requests().filter((asked) => asked === path).length;
    expect(count(`/api/domains/${DOMAIN}`)).toBe(1);
    expect(count(`${DETAIL}/issues`)).toBe(1);
  });

  it('tells the bot part where the issues are, only when there is a report', async () => {
    const link = () =>
      document.querySelector('[data-part="bots"]')?.getAttribute('data-issues-href');
    await openSite({ at: '/bots', routes: PARTS_ON });
    expect(link()).toBe(`${SITE}/issues`);
    cleanup();
    await openSite({ at: '/bots', routes: PARTS_ON, status: null });
    expect(link()).toBeNull();
  });
});

describe('an address that moves on', () => {
  it('?cf= on Overview opens the bots, with one message and a clean address after it', async () => {
    const { address } = await openSite({ at: '?cf=connected&linked=2', routes: PARTS_ON });
    expect(parts()).toEqual(['bots']);
    expect(address()).toBe(`${SITE}/bots`);
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast.mock.calls[0][0].title).toBe('Cloudflare connected. 2 sites linked.');
  });

  it('a part that is off opens Overview', async () => {
    const { address } = await openSite({
      at: '/search?x=1',
      routes: { ...PARTS_ON, '/api/search-console/connections': disabled },
    });
    expect(address()).toBe(`${SITE}?x=1`);
    expect(h1()).toEqual(['example.com']);
  });

  it('?cf= stays on Overview when the bots are off, without a loop', async () => {
    const { address, go } = await openSite({ routes: { ...PARTS_ON, [VIEW]: cloudflareDisabled } });
    await go('?cf=connected');
    expect(address()).toBe(`${SITE}?cf=connected`);
    expect(h1()).toEqual(['example.com']);
  });

  it('a person who does not own the site gets its public page', async () => {
    const { address } = await openSite({ at: '/issues', answer: { isOwner: false } });
    expect(address()).toBe(`/domains/${DOMAIN}`);
    expect(pageText()).toContain('ANOTHER PAGE');
  });
});

describe('the head of the page', () => {
  it('has Scan again as the main button on Overview, and quieter on the other parts', async () => {
    const { go } = await openSite({ routes: PARTS_ON });
    expect(scanButton()?.textContent).toBe('Scan again');
    expect(scanButton()?.className).toContain('bg-primary');
    await go('/visibility');
    expect(scanButton()?.textContent).toBe('Scan again');
    expect(scanButton()?.className).not.toContain('bg-primary');
  });

  it('starts a scan and shows it', async () => {
    const { requests, fetch } = await openSite({ routes: PARTS_ON });
    fetch.mockClear();
    await click(scanButton() ?? undefined);
    expect(requests()).toContain(`/api/domains/${DOMAIN}/site-analyses`);
  });

  it('shares and exports only a site with a report', async () => {
    await openSite({ at: '/issues', routes: PARTS_ON });
    expect(buttonByName('Share site health report')).toBeDefined();
    expect(buttonByName('Download PDF')).toBeDefined();
    cleanup();
    await openSite({ at: '/issues', routes: PARTS_ON, status: null });
    expect(buttonByName('Share site health report')).toBeUndefined();
    expect(buttonByName('Download PDF')).toBeUndefined();
  });

  it('offers no first scan to an account without site scans', async () => {
    auth.user.plan = 'free';
    await openSite({ at: '/issues', status: null });
    expect(scanButton()).toBeNull();
  });
});

describe('a paused site', () => {
  const domain = { pausedAt: '2026-12-01T00:00:00.000Z' };

  it.each(['', '/visibility', '/issues', '/settings'])(
    'shows the notice on %s and starts no scan',
    async (at) => {
      await openSite({ at, domain, routes: PARTS_ON });
      expect(pageText()).toContain('This site is paused.');
      expect(scanButton()?.disabled).toBe(true);
    },
  );

  it('cannot start its first scan', async () => {
    await openSite({ status: null, domain, routes: PARTS_ON });
    expect(pageText()).toContain('This site is paused.');
    expect(buttonByName('Run a site scan')?.disabled).toBe(true);
  });

  it('an active site has no notice', async () => {
    await openSite({ routes: PARTS_ON });
    expect(pageText()).not.toContain('This site is paused.');
  });
});

describe('a site that is not verified', () => {
  const domain = { verificationStatus: 'unverified' };

  it('says so on each part, and the button opens the steps', async () => {
    await openSite({ at: '/issues', domain, routes: PARTS_ON });
    expect(pageText()).toContain('Not verified');
    await click(buttonByName('Verify this site'));
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  });
});

describe('while a scan runs', () => {
  const OTHER_PARTS = ['/visibility', '/search', '/bots', '/issues', '/pages', '/settings'];

  it.each(OTHER_PARTS)('%s has one line about it, with a link to Overview', async (at) => {
    await openSite({ at, status: 'analyzing', routes: PARTS_ON });
    expect(document.querySelectorAll('[data-testid="site-scan-line"]')).toHaveLength(1);
    expect(progressLine()?.getAttribute('role')).toBe('status');
    expect(progressLine()?.textContent).toContain('5 of 24 pages');
    expect(progressLine()?.querySelector('a')?.getAttribute('href')).toBe(SITE);
    expect(parts()).not.toContain('runner');
  });

  it('Overview has the progress itself', async () => {
    await openSite({ status: 'analyzing', routes: PARTS_ON });
    expect(parts()).toEqual(['runner', 'summaries']);
    expect(progressLine()).toBeNull();
  });

  it('the line asks for the choice of the pages when the scan waits for it', async () => {
    await openSite({ at: '/bots', status: 'awaiting_curation', routes: PARTS_ON });
    expect(progressLine()?.textContent).toContain('waits for you');
    expect(scanButton()).toBeNull();
  });

  it('a complete scan has no line', async () => {
    await openSite({ at: '/bots', routes: PARTS_ON });
    expect(progressLine()).toBeNull();
  });
});

describe('before the first report', () => {
  it.each(['/issues', '/pages', '/agent-readiness'])('%s says what to do', async (at) => {
    await openSite({ at, status: null, routes: PARTS_ON });
    expect(pageText()).toContain('Run a site scan to see this.');
    expect(linkByName('Open Overview')?.getAttribute('href')).toBe(SITE);
    expect(parts()).toEqual([]);
  });

  it('during the first scan the part does not ask for one', async () => {
    await openSite({ at: '/issues', status: 'analyzing', routes: PARTS_ON });
    expect(pageText()).not.toContain('Run a site scan to see this.');
    expect(pageText()).toContain('when the site scan is complete');
    // The site can have an older report: the server sends none during a scan.
    expect(pageText()).toContain('A site scan is running');
    expect(pageText()).not.toContain('No completed scan yet');
  });
});

describe('a site that does not load', () => {
  it('an address of a deleted site says that the site is not there', async () => {
    await openSite({ at: '/issues', routes: { [`/api/domains/${DOMAIN}`]: notFound } });
    expect(pageText()).toContain('Site not found');
  });

  it('a person who is signed out comes back to the same part', async () => {
    const gone = { status: 401, body: { message: 'Not signed in' } };
    await openSite({ at: '/issues', routes: { [`/api/domains/${DOMAIN}`]: gone } });
    expect(linkByName('Sign in')?.getAttribute('href')).toBe(
      `/auth/login?returnTo=${encodeURIComponent(`${SITE}/issues`)}`,
    );
  });

  it('a refetch that fails for a moment keeps the page, and a deleted site does not', async () => {
    const { client } = await openSite({ at: '/visibility', routes: PARTS_ON });
    const before = document.querySelector('[data-part="visibility"]');
    const refetchWith = async (error: Error) => {
      const queryFn = () => Promise.reject(error);
      await act(async () => {
        await client
          .fetchQuery({ queryKey: ['domain', DOMAIN], queryFn, staleTime: 0 })
          .catch(() => undefined);
      });
      await settle();
    };
    await refetchWith(new ApiError(503, {}, 'down'));
    expect(document.querySelector('[data-part="visibility"]')).toBe(before);
    await refetchWith(new ApiError(404, {}, 'gone'));
    expect(pageText()).toContain('Site not found');
  });
});

describe('the free snapshot', () => {
  const SNAPSHOT = `${BASE}/snapshot`;

  it('is never requested by Overview or by the menu rules', async () => {
    auth.user.plan = 'free';
    const { requests, go } = await openSite({
      status: null,
      routes: { ...PARTS_ON, [SNAPSHOT]: ok(snapshot()), '/api/cloudflare/connections': ok([]) },
    });
    await go('/bots');
    await go('/settings');
    expect(requests()).not.toContain(SNAPSHOT);
  });
});
