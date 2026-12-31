// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import {
  buttonByName,
  cleanup,
  click,
  notFound,
  pageText,
} from '@/components/search-console/test-utils';
import { trackEvent } from '@/lib/analytics';
import {
  crawlerRefused,
  formatErrorMessage,
} from '../../../../server/workers/analysis/errorDetection';
import {
  address,
  byTestId,
  changeWidth,
  DOWN,
  h1,
  jsGap,
  mainButtons,
  openReport,
  openTab,
  PAGE_URL,
  part,
  person,
  REPORT,
  reportRoutes,
  tabByName,
  tabNames,
  wait,
} from './test-utils';

const chart = vi.hoisted(() => ({ loaded: false }));
vi.mock('@/components/score-history-chart', () => {
  chart.loaded = true;
  return { ScoreHistoryChart: () => <p>THE CHART</p> };
});
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));

const ALL_TABS = [
  'Summary',
  'Fixes',
  'Content',
  'Crawlability',
  'Agent readiness',
  'What AI reads',
  'History',
];
const PHONE = 390;
const pro = person('pro1');

/** Types like a person: React reads the value from the event. */
async function type(field: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
/** On a computer: the parts that are not hidden. */
const shownParts = () =>
  ALL_TABS.filter((name) => part(name) && !part(name)!.classList.contains('hidden'));
const scanField = () => byTestId('input-url') as HTMLInputElement;

afterEach(cleanup);

// First, because a module loads only once.
describe('History', () => {
  it('loads the chart only when it opens, and then keeps it', async () => {
    await openReport({ user: pro, inApp: true });
    expect(chart.loaded).toBe(false);
    expect(part('History')?.textContent).not.toContain('THE CHART');

    await click(tabByName('History'));
    await vi.waitFor(() => expect(part('History')?.textContent).toContain('THE CHART'));
    await click(tabByName('Summary'));
    expect(part('History')?.textContent).toContain('THE CHART');
  });
});

describe('the tabs of a page report', () => {
  it('are seven, and Summary is open', async () => {
    await openReport({ user: pro, inApp: true });
    expect(tabNames()).toEqual(ALL_TABS);
    expect(openTab()).toBe('Summary');
    // A person who reads with a screen reader hears one group, and the arrow keys move in it.
    const names = ALL_TABS.map((name) => (tabByName(name) as HTMLInputElement).name);
    expect(new Set(names).size).toBe(1);
  });

  it('have their own address, and the back button leaves the report', async () => {
    await openReport({ user: pro, inApp: true, at: '?x=a%20b&tab=crawlability#place' });
    expect(openTab()).toBe('Crawlability');
    const entries = window.history.length;

    await click(tabByName('Fixes'));
    expect(openTab()).toBe('Fixes');
    expect(address()).toBe(`/dashboard/report/${REPORT}?x=a%20b&tab=fixes#place`);

    await click(tabByName('Summary'));
    expect(address()).toBe(`/dashboard/report/${REPORT}?x=a%20b#place`);
    expect(window.history.length).toBe(entries);
  });

  // The address changed and the page did not: only the tab that was open first had this.
  it.each([
    ['Summary', ''],
    ['Content', '?tab=content'],
  ])('open %s again, when the report opened with it', async (first, at) => {
    await openReport({ at });
    for (const next of ['Fixes', first, 'Crawlability', first]) {
      await click(tabByName(next));
      expect(openTab()).toBe(next);
      expect(shownParts()).toEqual([next]);
    }
  });

  it('open Summary for a tab that does not exist', async () => {
    await openReport({ at: '?tab=nope' });
    expect(openTab()).toBe('Summary');
  });

  it('stay in the page when they are closed, so print shows them', async () => {
    await openReport({ user: pro, inApp: true });
    expect(part('Content')?.textContent).toContain('Content Analysis');
    expect(part('Crawlability')?.textContent).toContain('Crawlability');
    expect(part('What AI reads')?.textContent).toContain('The guide of the bot');
    expect(part('Fixes')?.textContent).toContain('Fix Checklist');
    expect(part('Agent readiness')?.querySelector('#agent-readiness')).not.toBeNull();
  });

  it.each([
    ['button-scroll-content', 'Content'],
    ['button-scroll-crawlability', 'Crawlability'],
    ['button-scroll-agent-readiness', 'Agent readiness'],
  ])('open from the score card: %s', async (testId, name) => {
    await openReport({ user: pro, inApp: true });
    await click(byTestId(testId));
    expect(openTab()).toBe(name);
    // The button is gone, so the focus goes to the opened part.
    expect(document.activeElement?.textContent).toBe(name);
  });

  it('have no Agent readiness in a report from before that check', async () => {
    await openReport({
      at: '?tab=agent-readiness',
      report: { data: { agent_readiness_analysis: undefined } },
    });
    expect(tabNames()).toEqual(ALL_TABS.filter((name) => name !== 'Agent readiness'));
    expect(openTab()).toBe('Summary');
    expect(byTestId('button-scroll-agent-readiness')).toBeUndefined();
  });

  it('have one main button each', async () => {
    for (const user of [pro, person('free')]) {
      await openReport({ user, inApp: true });
      for (const name of ALL_TABS) {
        expect(mainButtons(part(name)).length, name).toBeLessThanOrEqual(1);
      }
      cleanup();
    }
    await openReport({ report: { ownerPaid: false, locked: ['fixFiles'] } });
    for (const name of ALL_TABS) {
      expect(mainButtons(part(name)).length, name).toBeLessThanOrEqual(1);
    }
    expect(mainButtons(part('Summary'))).toEqual(['See how to fix this']);
  });

  it('gives the main button to the free AI snapshot, but not before an urgent problem', async () => {
    const offer = (state: string) => ({
      [`/api/report/${REPORT}/ai-snapshot`]: {
        body: { success: true, data: { state, hostname: 'example.com', site: null, view: null } },
      },
    });
    await openReport({ user: person('free'), inApp: true, routes: offer('available') });
    expect(mainButtons(part('Summary'))).toEqual(['Ask the AI engines']);
    cleanup();
    await openReport({
      report: { ownerPaid: false, locked: ['fixFiles'] },
      routes: offer('sign_up'),
    });
    expect(mainButtons(part('Summary'))).toEqual(['See how to fix this']);
    expect(byTestId('snapshot-offer')?.textContent).toContain('Create a free account');
  });
});

describe('Summary', () => {
  it('has the score, the screenshot, the description, three fixes and the scan field', async () => {
    await openReport({ user: pro, inApp: true });
    const summary = part('Summary')!;
    expect(summary.textContent).toContain('AI Readiness Score');
    expect(byTestId('img-screenshot', summary)).toBeDefined();
    expect(summary.textContent).toContain('A guide about bikes.');
    expect(summary.querySelectorAll('[data-testid="top-fix"]')).toHaveLength(3);
    expect(byTestId('input-url', summary)).toBeDefined();

    await click(buttonByName(/^See all \d+ fixes$/));
    expect(openTab()).toBe('Fixes');
  });

  it('warns when 30% of the text is missing, and opens Crawlability', async () => {
    await openReport({
      report: { data: { isJavascriptRendered: true, jsVisibilityGap: jsGap(81) } },
    });
    expect(part('Summary')?.textContent).toContain('81% of your content is missing');
    await click(buttonByName(/Learn more/));
    expect(openTab()).toBe('Crawlability');
    expect(part('Crawlability')?.textContent).toContain('Critical Gap');
  });

  it('leaves a smaller gap to Crawlability', async () => {
    await openReport({
      report: { data: { isJavascriptRendered: true, jsVisibilityGap: jsGap(15) } },
    });
    expect(part('Summary')?.textContent).not.toContain('AI Crawler Compatibility');
    expect(part('Crawlability')?.textContent).toContain('Partial Gap');
  });

  it('counts the problem panel only when a person can see it', async () => {
    const shown = () =>
      vi.mocked(trackEvent).mock.calls.filter(([name]) => name === 'urgency_panel_shown').length;
    await openReport({ at: '?tab=content', report: { ownerPaid: false } });
    expect(byTestId('urgency-panel')).toBeDefined();
    expect(shown()).toBe(0);
    await click(tabByName('Summary'));
    expect(shown()).toBe(1);
    await click(tabByName('Content'));
    await click(tabByName('Summary'));
    expect(shown()).toBe(1);
  });
});

describe('what a person does with a report', () => {
  const sent = (event: string) =>
    vi
      .mocked(trackEvent)
      .mock.calls.filter(([name]) => name === event)
      .map(([, data]) => data);
  const stubClipboard = (writeText: () => Promise<void>) =>
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });

  it('counts each tab that opens, but not Summary, which is always first', async () => {
    await openReport({ user: pro });
    expect(sent('report_tab_viewed')).toEqual([]);
    await click(tabByName('Fixes'));
    await click(tabByName('Summary'));
    await click(tabByName('Content'));
    expect(sent('report_tab_viewed')).toEqual([{ tab: 'fixes' }, { tab: 'content' }]);
  });

  it('counts a copied fix list and a copied link', async () => {
    stubClipboard(async () => undefined);
    await openReport({ user: pro, at: '?tab=fixes' });
    await click(buttonByName(/^Copy$/));
    expect(sent('fix_taken')).toEqual([{ kind: 'list_copied' }]);
    await click(byTestId('button-share-report'));
    expect(sent('share_link_copied')).toEqual([{ kind: 'page' }]);
  });

  it('counts the locked part of Fixes only when a person can see it', async () => {
    await openReport({ report: { ownerPaid: false } });
    expect(byTestId('locked-section-monitoring')).toBeDefined();
    expect(sent('upgrade_prompt_shown')).toEqual([]);
    await click(tabByName('Fixes'));
    expect(sent('upgrade_prompt_shown')).toEqual([{ feature: 'report_fixes' }]);
  });

  it('counts a PDF, and the upgrade message in its place', async () => {
    Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined });
    const save = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockReturnValue();
    await openReport({ user: pro, routes: { [`/api/report/${REPORT}/pdf`]: { body: {} } } });
    await click(byTestId('button-download-pdf'));
    expect(save).toHaveBeenCalledTimes(1);
    save.mockRestore();
    expect(sent('pdf_downloaded')).toEqual([{ kind: 'page' }]);
    expect(sent('upgrade_prompt_shown')).toEqual([]);
    cleanup();

    await openReport({ user: person('free') });
    await click(byTestId('button-download-pdf'));
    expect(sent('pdf_downloaded')).toEqual([]);
    expect(sent('upgrade_prompt_shown')).toEqual([{ feature: 'pdf' }]);
  });
});

describe('a visitor without an account', () => {
  const locked = ['fixFiles', 'pdfExport'];
  const usage = (scansToday: number) => ({
    '/api/usage': { body: { plan: 'anonymous', scansToday, dailyCap: 3, isUnlimited: false } },
  });

  it('sees the fixes, and the problem panel leads to them', async () => {
    await openReport({ report: { ownerPaid: false, locked }, routes: usage(1) });
    expect(byTestId('top-fix', part('Summary'))).toBeDefined();
    expect(part('Fixes')?.textContent).toContain('Fix Checklist');
    await click(buttonByName('See how to fix this'));
    expect(openTab()).toBe('Fixes');
  });

  it('goes to the plans from the parts that a free account does not open', async () => {
    await openReport({ report: { ownerPaid: false, locked }, routes: usage(1) });
    const lock = byTestId('locked-section-monitoring', part('Fixes'))!;
    expect(lock.querySelector('a')?.textContent).toBe('See plans');
    expect(lock.querySelector('a')?.getAttribute('href')).toBe('/pricing');
    expect(part('Fixes')?.textContent).not.toContain('Sign up');
  });

  it('is asked to make an account only when no free scan is left', async () => {
    await openReport({ report: { ownerPaid: false, locked }, routes: usage(2) });
    expect(buttonByName('Create free account')).toBeUndefined();
    cleanup();
    await openReport({ report: { ownerPaid: false, locked }, routes: usage(3) });
    expect(buttonByName('Create free account')).toBeDefined();
    expect(pageText()).toContain('You have used your 3 free scans for today');
  });
});

describe('the scan field', () => {
  it('opens the new report, with its own address in the field', async () => {
    const next = 'bbbbbbbb-1111-4222-8333-444455556666';
    await openReport({
      user: pro,
      inApp: true,
      routes: {
        '/api/analyze': { body: { jobId: next } },
        ...reportRoutes({ id: next, url: 'https://example.com/next', isOwner: true }),
      },
    });
    expect(scanField().value).toBe(PAGE_URL);
    // A phone would open its keyboard.
    expect(document.activeElement).not.toBe(scanField());
    await type(scanField(), 'example.com/next');
    await act(async () => scanField().form!.requestSubmit());
    await wait();
    expect(address()).toBe(`/dashboard/report/${next}`);
    expect(h1()).toEqual(['https://example.com/next']);
    expect(scanField().value).toBe('https://example.com/next');
  });

  // A late answer of the server must not bring the old address back.
  it('keeps what a person typed, also an empty field', async () => {
    const { client } = await openReport({ user: pro, inApp: true });
    for (const value of ['example.org', '']) {
      await type(scanField(), value);
      await act(async () => {
        client.setQueryData(['/api/usage'], { plan: 'pro1', used: 1 });
        await client.invalidateQueries({ queryKey: ['/api/auth/user'] });
      });
      await wait();
      expect(scanField().value).toBe(value);
    }
  });

  it('asks a visitor without scans to sign up, and says another error under the field', async () => {
    const { setRoutes } = await openReport({
      routes: {
        '/api/analyze': {
          status: 429,
          body: { code: 'SCAN_GUARDRAIL_REACHED', reason: 'anon_daily_cap' },
        },
      },
    });
    await act(async () => scanField().form!.requestSubmit());
    await wait();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    await click(buttonByName('Close'));

    setRoutes({ '/api/analyze': { status: 400, body: { message: 'This address is private.' } } });
    await act(async () => scanField().form!.requestSubmit());
    await wait();
    expect(part('Summary')?.textContent).toContain('This address is private.');
  });
});

describe('on a phone', () => {
  const isOpen = (name: string) => (part(name) as HTMLDetailsElement).open;
  const section = (name: string) => part(name)!.querySelector('summary')!;
  const openSections = () => ALL_TABS.filter(isOpen);

  it('has seven sections, and Summary is open', async () => {
    await openReport({ user: pro, inApp: true, width: PHONE });
    expect(tabNames()).toEqual([]);
    expect(document.querySelectorAll('details > summary h2')).toHaveLength(7);
    expect(openSections()).toEqual(['Summary']);
  });

  it('opens only the section in the address', async () => {
    await openReport({ user: pro, inApp: true, width: PHONE, at: '?tab=crawlability' });
    expect(openSections()).toEqual(['Crawlability']);
  });

  it('can have more than one open, and the address has the last one', async () => {
    await openReport({ user: pro, inApp: true, width: PHONE });
    await click(section('Content'));
    expect(openSections()).toEqual(['Summary', 'Content']);
    expect(address()).toBe(`/dashboard/report/${REPORT}?tab=content`);
    await click(section('Content'));
    expect(openSections()).toEqual(['Summary']);
    await click(byTestId('button-scroll-content'));
    expect(openSections()).toEqual(['Summary', 'Content']);
  });

  it('keeps the open sections when an answer comes late', async () => {
    const { client } = await openReport({ user: pro, inApp: true, width: PHONE });
    await click(section('Fixes'));
    await act(async () => client.invalidateQueries({ queryKey: ['/api/auth/user'] }));
    await wait();
    expect(openSections()).toEqual(['Summary', 'Fixes']);
  });
});

describe('when a phone turns', () => {
  it.each([
    ['to the wide view', PHONE, 1024],
    ['to the narrow view', 1024, PHONE],
  ])('keeps what the person typed and chose: %s', async (_name, from, to) => {
    await openReport({ user: pro, inApp: true, width: from, at: '?tab=fixes' });
    const typed = 'https://example.com/other';
    await type(scanField(), typed);
    const daily = () => buttonByName(/^daily$/i)!;
    const before = daily().className;
    await click(daily());
    const chosen = daily().className;
    expect(chosen).not.toBe(before);

    await changeWidth(to);
    expect(document.querySelectorAll('details > summary h2')).toHaveLength(to === PHONE ? 7 : 0);
    expect(tabNames()).toHaveLength(to === PHONE ? 0 : 7);
    expect(scanField().value).toBe(typed);
    expect(daily().className).toBe(chosen);
    expect(address()).toBe(`/dashboard/report/${REPORT}?tab=fixes`);
  });

  it('shows the tab of the address, also when its section was closed', async () => {
    await openReport({ user: pro, inApp: true, width: PHONE });
    const history = () => part('History')!.querySelector('summary')!;
    await click(history());
    await click(history());
    expect(address()).toContain('?tab=history');
    expect((part('History') as HTMLDetailsElement).open).toBe(false);

    await changeWidth(1024);
    expect(openTab()).toBe('History');
    expect(shownParts()).toEqual(['History']);
    await vi.waitFor(() => expect(part('History')?.textContent).toContain('THE CHART'));
  });

  it('counts the sign-up panel once', async () => {
    const shown = () =>
      vi.mocked(trackEvent).mock.calls.filter(([name]) => name === 'urgency_panel_shown').length;
    await openReport({ width: PHONE, report: { ownerPaid: false } });
    expect(shown()).toBe(1);
    await changeWidth(1024);
    await changeWidth(PHONE);
    expect(byTestId('urgency-panel')).toBeDefined();
    expect(shown()).toBe(1);
  });
});

describe('the head', () => {
  it('is the address of the page, with the date, Share and PDF', async () => {
    await openReport({ user: pro, inApp: true });
    expect(h1()).toEqual([PAGE_URL]);
    expect(byTestId('domain-run-stamp')?.textContent).toMatch(/^Report from Dec 24, 2026 at/);
    expect(byTestId('domain-identity-bar')?.textContent).not.toMatch(/Verified|Not verified/);
    expect(byTestId('button-share-report')).toBeDefined();
    expect(byTestId('button-download-pdf')).toBeDefined();
    expect(pageText().match(/Report from/g)).toHaveLength(1);
  });

  it('names the browser tab after the report', async () => {
    document.title = 'Before';
    await openReport({ user: pro, inApp: true });
    expect(document.title).toBe('GenReady Report - example.com - 2026-12-24');
    cleanup();
    expect(document.title).toBe('Before');
  });
});

describe('a scan that runs or failed', () => {
  it('shows the progress without tabs', async () => {
    await openReport({ user: pro, inApp: true, report: { status: 'processing' } });
    expect(tabNames()).toEqual([]);
    expect(pageText()).toContain('Scanning your page');
  });

  it.each([
    ['complete', () => expect(tabNames()).toEqual(ALL_TABS)],
    ['failed', () => expect(h1()).toEqual(['This page scan failed'])],
    ['cancelled', () => expect(h1()).toEqual(['This page scan was cancelled'])],
  ])('shows the result when the scan becomes %s, and asks no more', async (status, isShown) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { requests, setRoutes } = await openReport({
        user: pro,
        inApp: true,
        report: { status: 'processing' },
      });
      const asked = () => requests().filter((p) => p === `/api/report/${REPORT}/status`).length;
      const pass = async (ms: number) => {
        await act(async () => vi.advanceTimersByTimeAsync(ms));
        await wait();
      };
      expect(asked()).toBe(1);
      await pass(3000);
      expect(asked()).toBe(2);
      expect(pageText()).toContain('Scanning your page');

      setRoutes(reportRoutes({ isOwner: true, status }));
      await pass(3000);
      isShown();
      expect(pageText()).not.toContain('Scanning your page');
      expect(asked()).toBe(3);
      await pass(12_000);
      expect(asked()).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });

  const failed = { status: 'failed', errorMessage: 'The website took too long to respond.' };
  it('says the reason to the owner, and scans the page again', async () => {
    const { requests } = await openReport({ user: pro, inApp: true, report: failed });
    expect(tabNames()).toEqual([]);
    expect(h1()).toHaveLength(1);
    expect(byTestId('text-error-message')?.textContent).toContain('took too long to respond');
    expect(pageText()).toContain(PAGE_URL);
    await click(byTestId('button-retry'));
    expect(requests()).toContain('/api/analyze');
  });

  it.each([
    ['the owner', { user: pro, inApp: true }],
    ['a visitor', {}],
  ])('says to %s that a cancelled scan has no result, and scans again', async (_who, viewer) => {
    const report = { status: 'cancelled', errorMessage: 'Cancelled by user via API' };
    const { requests } = await openReport({ ...viewer, report });
    expect(h1()).toEqual(['This page scan was cancelled']);
    expect(byTestId('text-error-message')?.textContent).toBe(
      'The scan stopped before the end, so it has no result.',
    );
    await click(byTestId('button-retry'));
    expect(requests()).toContain('/api/analyze');
  });

  // The list of a refused scan shows that its text was written for users.
  it('tells a visitor that the site refused our crawler, and what the owner can do', async () => {
    const { errorMessage, errorDetails } = crawlerRefused({
      status: 403,
      requestedUrl: PAGE_URL,
      finalUrl: PAGE_URL,
      isSignedIn: false,
    });
    const stored = formatErrorMessage(errorMessage, errorDetails);
    await openReport({ report: { status: 'failed', errorMessage: stored } });
    const shown = byTestId('text-error-message')?.textContent;
    expect(shown).toContain('refused our crawler, GenReadyBot, with HTTP 403');
    expect(shown).toContain('sign in or create a free account');
    expect(shown).toContain('the name of a desktop browser');
  });

  // An unsafe redirect stores the message of the exception, with a private address.
  it('tells no stored text to other people', async () => {
    const errorMessage = "Unsafe location (Hostname 'db' resolves to private IP '10.0.0.7')";
    await openReport({ report: { status: 'failed', errorMessage } });
    expect(document.body.innerHTML).not.toContain('10.0.0.7');
    expect(byTestId('text-error-message')?.textContent).toBe(
      'The scan did not finish. Check the address, then try again.',
    );
  });
});

describe('a report that does not load', () => {
  const statusPath = `/api/report/${REPORT}/status`;
  const reportPath = `/api/report/${REPORT}`;
  const badId = { status: 400, body: { message: 'Invalid report ID format' } };

  it.each([
    ['the status is not there', { [statusPath]: notFound }],
    ['the report is not there', { [reportPath]: notFound }],
    ['the address has no id', { [statusPath]: badId }],
  ])('says "not found" when %s', async (_name, routes) => {
    await openReport({ routes });
    expect(h1()).toEqual(['Report not found']);
    expect(buttonByName('Try again')).toBeUndefined();
  });

  it.each([
    ['the status', statusPath],
    ['the report', reportPath],
  ])('loads %s again after an error of the server', async (_name, path) => {
    const { setRoutes, requests } = await openReport({ routes: { [path]: DOWN } });
    expect(h1()).toEqual(['Could not load this report']);
    const asked = requests().filter((p) => p === path).length;
    expect(asked).toBe(1);
    setRoutes(reportRoutes());
    await click(buttonByName('Try again'));
    await wait();
    expect(h1()).toEqual([PAGE_URL]);
  });

  // The page and the header must not keep each other loading.
  it.each([
    ['a report', {}],
    ['a report of this person', { report: { isOwner: true } }],
    ['no report', { routes: { [statusPath]: notFound } }],
  ])('asks for a failed account only a few times: %s', async (_name, options) => {
    const { requests } = await openReport({ user: DOWN, ...options });
    const asked = () => requests().filter((path) => path === '/api/auth/user').length;
    await wait();
    const before = asked();
    await wait();
    await wait();
    expect(asked()).toBe(before);
    // Each part that needs the account asks once when it mounts.
    expect(before).toBeLessThanOrEqual(4);
    expect(h1()).toHaveLength(1);
  });
});
