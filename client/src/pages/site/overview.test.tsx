// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import {
  buttonByName,
  cleanup,
  click,
  pageText,
  settle,
} from '@/components/search-console/test-utils';
import { DOMAIN } from '@/components/ai-visibility/test-fixtures';
import { selfHost } from '@shared/selfHost';
import { lastComplete, linkByName, OLD, openSite, parts, RUN, siteAnswer, run } from './test-utils';

const auth = vi.hoisted(() => ({ user: { plan: 'pro', role: 'user' } }));
const toast = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({ ...auth, isAdmin: false, account: null, isLoading: false }),
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));
vi.mock('@/hooks/use-hidden-site-parts', () => ({ useHiddenSiteParts: () => new Set() }));
vi.mock('@shared/selfHost', async (original) => ({
  ...(await original<typeof import('@shared/selfHost')>()),
  selfHost: vi.fn(() => null),
}));

const marker = vi.hoisted(
  () => (name: string) =>
    function Marker() {
      return <div data-part={name} />;
    },
);
vi.mock('./part-summaries', () => ({ PartSummaries: marker('summaries') }));
vi.mock('@/components/site-analysis-runner-panel', () => ({
  SiteAnalysisRunnerPanel: marker('runner'),
}));
vi.mock('@/components/site-analysis-delta-card', () => ({
  SiteAnalysisDeltaCard: marker('delta'),
}));
vi.mock('@/components/domain-score-history-chart', () => ({
  DomainScoreHistoryChart: marker('history'),
}));
vi.mock('@/components/report-header', async () => {
  const { useHelpPanel } = await import('@/components/ui/help-panel');
  return {
    ReportHeader: () => {
      const { openHelp } = useHelpPanel();
      return (
        <button type="button" data-part="report" onClick={() => openHelp('header-topic')}>
          Help in the header
        </button>
      );
    },
  };
});

const REPORT = ['report', 'summaries', 'delta', 'history'];
const scanButton = () => document.querySelector('[data-testid="button-rerun-site-analysis"]');
const at = (text: string) => pageText().indexOf(text);

beforeEach(() => {
  auth.user.plan = 'pro';
  vi.mocked(selfHost).mockReturnValue(null);
});
afterEach(cleanup);

describe('Overview', () => {
  it('shows the report, a summary of the parts and the change since the last scan', async () => {
    await openSite();
    expect(parts()).toEqual(REPORT);
  });

  it('opens the help from the report', async () => {
    await openSite();
    await click(buttonByName('Help in the header'));
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    await click(buttonByName('Close help panel'));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
});

describe('Overview before the first scan', () => {
  it('offers the scan with one main button', async () => {
    const { requests } = await openSite({ status: null });
    expect(at('Start your first site scan')).toBeGreaterThan(-1);
    expect(parts()).toEqual(['summaries']);
    expect(scanButton()).toBeNull();
    await click(buttonByName('Scan the site'));
    expect(requests()).toContain(`/api/domains/${DOMAIN}/site-analyses`);
  });

  it('shows the plans to an account without site scans', async () => {
    auth.user.plan = 'free';
    await openSite({ status: null });
    expect(pageText()).toContain('Site scans are included with paid plans');
    expect(linkByName('See plans')?.getAttribute('href')).toBe('/pricing');
    expect(buttonByName('Scan the site')).toBeUndefined();
  });

  it('shows no plans on a self-hosted copy', async () => {
    vi.mocked(selfHost).mockReturnValue({ address: 'http://localhost', turnstileSiteKey: null });
    auth.user.plan = 'free';
    await openSite({ status: null });
    expect(pageText()).not.toContain('paid plans');
  });
});

describe('Overview while a new scan is not complete', () => {
  const answer = { lastCompleteSiteAnalysis: lastComplete };
  const routes = {
    [`/api/site-analyses/${OLD}`]: { body: { siteAnalysis: lastComplete, pages: [] } },
  };
  const stamp = () => document.querySelector('[data-testid="domain-run-stamp"]')?.textContent;

  it.each(['discovering', 'awaiting_curation', 'analyzing', 'paused'] as const)(
    'keeps the last report below the scan, and names its date: %s',
    async (status) => {
      await openSite({ status, answer, routes });
      expect(parts()).toEqual(['runner', ...REPORT]);
      expect(pageText()).toContain('The report below is from December 8.');
      expect(stamp()).toMatch(/^Report from Dec 8, 2026 at .+\. A new scan is not complete yet\.$/);
      expect(buttonByName('Download PDF')).toBeDefined();
    },
  );

  it('shows the new report as soon as the scan is complete', async () => {
    const { setStatus } = await openSite({ status: 'analyzing', answer, routes });
    await setStatus('complete');
    expect(parts()).toEqual(REPORT);
    expect(pageText()).not.toContain('The report below');
    expect(stamp()).toMatch(/^Report from Dec 15, 2026 at [^.]+$/);
  });

  it('promises no report during the first scan', async () => {
    await openSite({ status: 'analyzing', answer: { lastCompleteSiteAnalysis: null } });
    expect(parts()).toEqual(['runner', 'summaries']);
    expect(pageText()).not.toContain('The report below');
    expect(stamp()).toBe('A site scan is running');
  });
});

describe('Overview after a run in which every page failed', () => {
  const nextAvailable = new Date(Date.now() + 5 * 24 * 3600 * 1000);
  const refusal = { error: 'weekly_cap_reached', nextAvailable: nextAvailable.toISOString() };
  const day = (date: Date) => date.toLocaleDateString(undefined, { month: 'long', day: 'numeric' });
  const oldRun = {
    [`/api/site-analyses/${OLD}`]: { body: { siteAnalysis: lastComplete, pages: [] } },
  };
  const openFailed = (answer: Record<string, unknown>) =>
    openSite({ status: 'failed', answer, routes: oldRun });

  it('shows the last complete report below the reason, and names its date', async () => {
    await openFailed({ lastCompleteSiteAnalysis: lastComplete, nextRunRefusal: refusal });
    expect(parts()).toEqual(REPORT);
    expect(pageText()).toContain('The crawl stopped.');
    expect(at('Last site scan failed')).toBeGreaterThan(-1);
    expect(at('Last site scan failed')).toBeLessThan(at('Help in the header'));
    expect(pageText()).toContain(
      `The report below is from ${day(new Date('2026-12-08T12:00:00Z'))}.`,
    );
  });

  it('downloads the PDF of the report that it shows', async () => {
    const { requests } = await openFailed({
      lastCompleteSiteAnalysis: lastComplete,
      nextRunRefusal: refusal,
    });
    await click(buttonByName('Download PDF'));
    expect(requests()).toContain(`/api/site-analyses/${OLD}/pdf`);
  });

  it('names the day of the next run, and offers none before it', async () => {
    await openFailed({ lastCompleteSiteAnalysis: null, nextRunRefusal: refusal });
    expect(pageText()).toContain(`You can run the next one on ${day(nextAvailable)}.`);
    expect(buttonByName('Retry')).toBeUndefined();
    expect(scanButton()).toBeNull();
    expect(pageText()).not.toContain('The report below');
  });

  it('offers a new run when the limit allows it', async () => {
    await openFailed({ lastCompleteSiteAnalysis: null, nextRunRefusal: null });
    expect(buttonByName('Retry')).toBeDefined();
    expect(pageText()).not.toContain('Your plan includes');
  });

  it('asks the server for the last report when the run fails while the page is open', async () => {
    const { client, fetch } = await openSite({ status: 'analyzing', routes: oldRun });
    const failed = siteAnswer('failed', {
      answer: { lastCompleteSiteAnalysis: lastComplete, nextRunRefusal: refusal },
    });
    const before = fetch.getMockImplementation()!;
    fetch.mockImplementation((input, init) =>
      String(input).endsWith(`/api/domains/${DOMAIN}`)
        ? Promise.resolve(new Response(JSON.stringify(failed)))
        : before(input, init),
    );
    await act(async () => {
      client.setQueryData(['site-analysis', RUN], { siteAnalysis: run('failed'), pages: [] });
    });
    await settle();
    expect(parts()).toEqual(REPORT);
    expect(buttonByName('Retry')).toBeUndefined();
  });
});

describe('the PDF button', () => {
  const press = async (plan: string) => {
    auth.user.plan = plan;
    const { requests } = await openSite();
    await click(buttonByName('Download PDF'));
    return {
      requested: requests().includes(`/api/site-analyses/${RUN}/pdf`),
      asked: document.querySelector('[role="dialog"]') !== null,
    };
  };

  it.each(['pro3', 'selfhost'])('on %s, one click starts the download', async (plan) => {
    expect(await press(plan)).toEqual({ requested: true, asked: false });
  });

  it('on an agency plan, it first asks for the client', async () => {
    expect(await press('agency10')).toEqual({ requested: false, asked: true });
  });

  it('on a free plan, it does neither and says why', async () => {
    expect(await press('free')).toEqual({ requested: false, asked: false });
    expect(toast.mock.calls[0][0].title).toBe('PDF export is a Pro feature');
  });
});
