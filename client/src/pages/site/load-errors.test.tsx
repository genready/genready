// @vitest-environment jsdom
/** What a site says when one of its requests fails: not "all is well", not "gone", not "Loading" without an end. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buttonByName,
  cleanup,
  click,
  pageText,
  settle,
} from '@/components/search-console/test-utils';
import { apiFailure, DOMAIN } from '@/components/ai-visibility/test-fixtures';
import {
  h1,
  issue,
  linkByName,
  OLD,
  lastComplete,
  openSite,
  pageRow,
  run,
  RUN,
} from './test-utils';

vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({
    user: { plan: 'pro', role: 'user' },
    isAdmin: false,
    account: null,
    isLoading: false,
  }),
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));
vi.mock('@/hooks/use-hidden-site-parts', () => ({ useHiddenSiteParts: () => new Set() }));
vi.mock('@/components/domain-fix-files-card', () => ({ DomainFixFilesCard: () => null }));
vi.mock('@/components/domain-issues-trend', () => ({ DomainIssuesTrend: () => null }));
vi.mock('@/components/section-grades', () => ({ SectionGrades: () => null }));
vi.mock('@/components/report-header', () => ({
  ReportHeader: ({ homepageHint }: { homepageHint?: string }) => <p>{homepageHint}</p>,
}));
vi.mock('@/components/site-analysis-delta-card', () => ({ SiteAnalysisDeltaCard: () => null }));
vi.mock('@/components/domain-score-history-chart', () => ({ DomainScoreHistoryChart: () => null }));

const SITE_API = `/api/domains/${DOMAIN}`;
const DETAIL = `/api/site-analyses/${RUN}`;
const failure = apiFailure(500, 'INTERNAL');
const tryAgain = () => click(buttonByName('Try again'));
const detail = (id = RUN) => ({
  body: { siteAnalysis: run('complete', { id }), pages: [pageRow('/first', 41)] },
});

afterEach(cleanup);

describe('the issues do not load', () => {
  it('says so in place of "No issues", and loads them on "Try again"', async () => {
    const { setRoutes } = await openSite({
      at: '/issues',
      routes: { [`${DETAIL}/issues`]: failure },
    });
    expect(pageText()).toContain('Could not load the issues.');
    expect(pageText()).not.toContain('No issues detected');

    setRoutes({ [`${DETAIL}/issues`]: { body: { issues: [issue('Titles')] } } });
    await tryAgain();
    expect(pageText()).toContain('Issues found - 1');
    expect(pageText()).not.toContain('Could not load');
  });
});

describe('the pages do not load', () => {
  it('says so in place of "Loading", and loads them on "Try again"', async () => {
    const { setRoutes } = await openSite({ at: '/pages', routes: { [DETAIL]: failure } });
    expect(pageText()).toContain('Could not load the pages.');
    expect(pageText()).not.toContain('Loading');

    setRoutes({ [DETAIL]: detail() });
    await tryAgain();
    expect(pageText()).toContain('Lowest scores first');
    expect(pageText()).toContain('/first');
  });

  it('after a failed scan, "Try again" asks for the pages of the report on show', async () => {
    const { setRoutes } = await openSite({
      at: '/pages',
      status: 'failed',
      answer: { lastCompleteSiteAnalysis: lastComplete, nextRunRefusal: null },
      routes: { [`/api/site-analyses/${OLD}`]: failure },
    });
    expect(pageText()).toContain('Could not load the pages.');

    setRoutes({ [`/api/site-analyses/${OLD}`]: detail(OLD) });
    await tryAgain();
    expect(pageText()).toContain('/first');
  });

  it('Overview says it in the card and in place of the screenshot', async () => {
    await openSite({ routes: { [DETAIL]: failure } });
    const card = () => document.querySelector('[data-testid="summary-pages"] p')?.textContent;
    await vi.waitFor(async () => {
      await settle();
      expect(card()).toBe('Could not load the pages.');
    });
    expect(pageText()).toContain('Could not load the pages of this scan');
  });
});

describe('the site does not load', () => {
  it.each([
    [404, 'Site not found'],
    [401, 'Sign in to see this site'],
    [403, 'Could not load this site'],
    [429, 'Could not load this site'],
    [500, 'Could not load this site'],
  ])('after an answer %i the title is "%s"', async (status, title) => {
    await openSite({ at: '/issues', routes: { [SITE_API]: apiFailure(status, 'CODE') } });
    expect(h1()).toEqual([title]);
    expect(!!buttonByName('Try again')).toBe(title === 'Could not load this site');
    expect(!!linkByName('Sign in')).toBe(status === 401);
  });

  it('a lost connection does not say that the site is gone, and "Try again" opens it', async () => {
    await openSite({
      at: '/settings',
      // The first request of the page is the one for the site.
      seed: () => vi.mocked(fetch).mockRejectedValueOnce(new TypeError('Failed to fetch')),
    });
    expect(h1()).toEqual(['Could not load this site']);
    await tryAgain();
    expect(h1()).toEqual(['Site settings']);
  });
});
