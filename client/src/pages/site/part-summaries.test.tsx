// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  disabled,
  notFound,
  ok,
  settle,
  type Routes,
} from '@/components/search-console/test-utils';
import {
  apiFailure,
  BASE,
  DOMAIN,
  notSetUp,
  overview,
  snapshot,
} from '@/components/ai-visibility/test-fixtures';
import { botView, CONNECTIONS, VIEW } from '@/components/ai-bots/test-fixtures';
import { aiVisibilityKeys } from '@/hooks/use-ai-visibility';
import { selfHost } from '@/lib/self-host';
import { issue, openSite, pageRow, run, RUN, SITE, type RunStatus } from './test-utils';

const auth = vi.hoisted(() => ({ user: { plan: 'pro', role: 'user' } }));
vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({ ...auth, isAdmin: false, account: null, isLoading: false }),
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));
vi.mock('@/lib/self-host', () => ({ selfHost: vi.fn(() => null) }));
vi.mock('@/components/report-header', () => ({ ReportHeader: () => null }));
vi.mock('@/components/site-analysis-runner-panel', () => ({ SiteAnalysisRunnerPanel: () => null }));
vi.mock('@/components/site-analysis-delta-card', () => ({ SiteAnalysisDeltaCard: () => null }));
vi.mock('@/components/domain-score-history-chart', () => ({ DomainScoreHistoryChart: () => null }));

const SEARCH = '/api/search-console/connections';
const SUMMARY = `/api/domains/${DOMAIN}/search-console/summary`;
const SNAPSHOT = `${BASE}/snapshot`;
const google = (over = {}) =>
  ok({ status: 'ok', ai: { clicks: 56, impressions: 1234 }, pages: [], ...over });
const siteChecks = { agentStandards: { detectedCount: 5, totalCount: 8, standards: [] } };
const ALL: Routes = {
  [BASE]: ok(overview()),
  [VIEW]: ok(botView()),
  [CONNECTIONS]: ok([]),
  [SEARCH]: ok([{ id: 'c1' }]),
  [SUMMARY]: google(),
  [`/api/site-analyses/${RUN}`]: {
    body: {
      siteAnalysis: run('complete', { siteChecks }),
      pages: [pageRow('/', 80), pageRow('/a', 41.4), pageRow('/b', null)],
    },
  },
  [`/api/site-analyses/${RUN}/issues`]: {
    body: { issues: [issue('Heading Structure'), issue('Robots.txt', 'crawlability')] },
  },
};

const card = (part: string) => document.querySelector(`[data-testid="summary-${part}"]`);
const sentence = (part: string) => card(part)?.querySelector('p')?.textContent;

async function open(routes: Routes = {}, status: RunStatus = 'complete') {
  const site = await openSite({ status, scan: { siteChecks }, routes: { ...ALL, ...routes } });
  // The sentences come after the first paint of the page.
  await vi.waitFor(async () => {
    await settle();
    for (const p of document.querySelectorAll('[data-testid^="summary-"] p')) {
      expect(p.textContent).not.toContain('Loading');
    }
  });
  return site;
}

beforeEach(() => {
  auth.user.plan = 'pro';
  vi.mocked(selfHost).mockReturnValue(null);
});
afterEach(cleanup);

describe('the summaries on Overview', () => {
  it('say one thing about each part and lead to it', async () => {
    await open();
    expect(sentence('visibility')).toMatch(/^Named in 34% of AI answers/);
    expect(sentence('search')).toBe(
      '1,234 impressions and 56 clicks in Google AI answers in the last 28 days.',
    );
    expect(sentence('bots')).toBe('1 bot is refused.');
    expect(sentence('issues')).toBe('2 issues. First: Robots.txt');
    expect(sentence('pages')).toBe('2 pages scanned. Lowest score: 41');
    expect(sentence('agent-readiness')).toBe('5 of 8 standards found.');
    const links = [...document.querySelectorAll('[data-testid^="summary-"] a')];
    expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['Open AI visibility', `${SITE}/visibility`],
      ['Open Google Search', `${SITE}/search`],
      ['Open AI bot visits', `${SITE}/bots`],
      ['Open Issues and fixes', `${SITE}/issues`],
      ['Open Pages', `${SITE}/pages`],
      ['Open Agent readiness', `${SITE}/agent-readiness`],
    ]);
  });

  it('are there with their links before the answers', async () => {
    await openSite({ routes: ALL });
    expect(card('visibility')?.querySelector('a')).not.toBeNull();
  });

  it('leave out a part that is off', async () => {
    await open({ [SEARCH]: disabled });
    expect(card('search')).toBeNull();
    expect(card('bots')).not.toBeNull();
  });

  it('before the first scan, the parts of the scan say what to do', async () => {
    await open({}, null);
    for (const part of ['issues', 'pages', 'agent-readiness']) {
      expect(sentence(part)).toBe('Scan the site to see this.');
    }
    expect(sentence('visibility')).toMatch(/^Named in/);
  });

  it('during a scan, no part asks for a scan', async () => {
    const running = { body: { siteAnalysis: run('analyzing'), pages: [] } };
    await open({ [`/api/site-analyses/${RUN}`]: running }, 'analyzing');
    for (const part of ['issues', 'pages', 'agent-readiness']) {
      expect(sentence(part)).toBe('The site scan is not complete yet.');
    }
  });

  it('a site without issues has none to fix', async () => {
    await open({ [`/api/site-analyses/${RUN}/issues`]: { body: { issues: [] } } });
    expect(sentence('issues')).toBe('No issues found.');
  });
});

describe('the summary of AI visibility', () => {
  it.each([
    ['the tracking is not set up', notSetUp(), 'Not set up'],
    [
      'the first answers are on their way',
      { state: 'active', latestWeek: null },
      'The first answers arrive soon.',
    ],
    [
      'the tracking waits',
      { state: 'draft', latestWeek: null, nextCheck: null },
      'Tracking starts in about 2 minutes.',
    ],
  ])('when %s', async (_, over, expected) => {
    await open({ [BASE]: ok(overview(over as object)) });
    expect(sentence('visibility')).toBe(expected);
  });

  it('when the numbers do not load', async () => {
    await open({ [BASE]: apiFailure(500, 'INTERNAL') });
    expect(sentence('visibility')).toBe('Could not load AI visibility.');
  });

  it('on a self-hosted copy without the key says that', async () => {
    vi.mocked(selfHost).mockReturnValue({ address: 'http://localhost', turnstileSiteKey: null });
    await open({ [BASE]: notFound });
    expect(sentence('visibility')).toBe('Not configured');
  });

  describe('of a free account', () => {
    beforeEach(() => {
      auth.user.plan = 'free';
    });

    it('asks for no snapshot, because that uses the only one of the account', async () => {
      const { requests } = await open({ [SNAPSHOT]: ok(snapshot()) });
      expect(requests()).not.toContain(SNAPSHOT);
      expect(sentence('visibility')).toBe('See how often AI answers name your brand.');
    });

    it('uses the snapshot that the part has loaded', async () => {
      const { client } = await openSite({ routes: ALL });
      client.setQueryData(aiVisibilityKeys.snapshot(DOMAIN), snapshot());
      await vi.waitFor(async () => {
        await settle();
        expect(sentence('visibility')).toBe('Your brand appears in 3 of 20 AI answers');
      });
    });
  });
});

describe('the summary of Google Search', () => {
  it.each([
    ['nobody connected it', { [SEARCH]: ok([]) }, 'Not connected'],
    ['the server has no key', { [SEARCH]: notFound }, 'Not configured'],
    ['Google has no numbers', { [SUMMARY]: google({ ai: null }) }, 'No data yet.'],
    ['the access ended', { [SUMMARY]: google({ status: 'revoked' }) }, 'Google access ended.'],
    [
      'no property matches',
      { [SUMMARY]: google({ status: 'no_property' }) },
      'No Search Console property matches this site.',
    ],
    [
      'the numbers do not load',
      { [SUMMARY]: apiFailure(500, 'INTERNAL') },
      'Could not load Google data. Try again later.',
    ],
  ])('when %s', async (_, routes, expected) => {
    await open(routes as Routes);
    expect(sentence('search')).toBe(expected);
  });
});

describe('the summary of AI bot visits', () => {
  it.each([
    ['no bot is refused', botView({ warnings: [] }), /^[\d,]+ visits in the last 28 days\.$/],
    ['no bot came', botView({ warnings: [], groups: [] }), /^No AI bot/],
    ['nobody connected it', botView({ state: 'not_connected' }), /^Not connected$/],
    ['the first days load', botView({ state: 'loading' }), /^GenReady is loading the visits/],
    ['the access ended', botView({ accessLost: true }), /^Cloudflare access ended\.$/],
  ])('when %s', async (_, view, expected) => {
    await open({ [VIEW]: ok(view) });
    expect(sentence('bots')).toMatch(expected);
  });

  it('of an account without the feature says what the part is', async () => {
    auth.user.plan = 'free';
    await open();
    expect(sentence('bots')).toBe('See which AI bots visit your site.');
  });

  it('on a self-hosted copy without the key says that', async () => {
    vi.mocked(selfHost).mockReturnValue({ address: 'http://localhost', turnstileSiteKey: null });
    const off = { status: 404, body: { success: false, error: { code: 'CLOUDFLARE_DISABLED' } } };
    await open({ [VIEW]: off });
    expect(sentence('bots')).toBe('Not configured');
  });
});
