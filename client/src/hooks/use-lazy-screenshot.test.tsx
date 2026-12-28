// @vitest-environment jsdom
/** The screenshot box of the site report and of the PDF. pages/self-host.test.tsx has the page report. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Route } from 'wouter';
import { ReportHeader } from '@/components/report-header';
import {
  cleanup,
  pageText,
  render,
  requestedPaths,
  settle,
  stubFetch,
  type Reply,
  type Routes,
} from '@/components/search-console/test-utils';
import { getQueryFn } from '@/lib/queryClient';
import { selfHost } from '@/lib/self-host';
import { byTestId, REPORT, reportRoutes, stubBrowser } from '@/pages/report/test-utils';
import SingleReportDocument from '@/print/SingleReportDocument';

vi.mock('@/lib/self-host', async (original) => ({
  ...(await original<typeof import('@/lib/self-host')>()),
  selfHost: vi.fn(() => null),
}));
vi.mock('@/components/score-history-chart', () => ({ ScoreHistoryChart: () => null }));

const CAPTURE = `/api/report/${REPORT}/screenshot`;
const SETTINGS = '/api/public-settings';
const settings = (screenshotsConfigured: boolean): Reply => ({ body: { screenshotsConfigured } });
const answer = (screenshotUrl: string | null): Reply => ({ body: { screenshotUrl } });
const LOADS = /Loading screenshot|Capturing website/;

const box = () => byTestId('report-screenshot-panel');
const picture = () => byTestId('img-screenshot')?.getAttribute('src');
const isCopy = () =>
  vi.mocked(selfHost).mockReturnValue({ address: 'http://localhost', turnstileSiteKey: null });

/** With the client of the app, which can ask for the settings. */
function show(node: ReactNode) {
  const queries = { retry: false, queryFn: getQueryFn({ on401: 'throw' }) };
  const client = new QueryClient({ defaultOptions: { queries } });
  return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

async function openSiteReport(routes: Routes, props = {}) {
  const fetch = stubFetch({ '/api/csrf-token': { body: { csrfToken: 'token' } }, ...routes });
  await show(
    <ReportHeader
      hostname="example.com"
      scores={{ overall: 72 }}
      siteChecks={null}
      homepageReportId={REPORT}
      {...props}
    />,
  );
  return {
    captures: () => requestedPaths(fetch).filter((path) => path === CAPTURE).length,
    paths: () => requestedPaths(fetch),
  };
}

async function openPdf(routes: Routes, screenshotUrl: string | null = null) {
  const table = reportRoutes();
  const report = table[`/api/report/${REPORT}`];
  report.body = { ...(report.body as object), screenshotUrl };
  const fetch = stubFetch({ ...table, '/api/history': { body: [] }, ...routes });
  window.history.pushState({}, '', `/print/report/${REPORT}`);
  await show(<Route path="/print/report/:jobId" component={SingleReportDocument} />);
  await settle();
  expect(pageText()).toContain('Crawlability');
  return { paths: () => requestedPaths(fetch) };
}

/** Longer than all tries together. */
const waitForLastTry = () => act(() => vi.advanceTimersByTimeAsync(60_000));

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  stubBrowser();
});
afterEach(() => {
  cleanup();
  vi.mocked(selfHost).mockReturnValue(null);
  vi.useRealTimers();
});

describe('a self-hosted copy without a screenshot service', () => {
  beforeEach(isCopy);

  it('has no box in the site report, and never asks for a picture', async () => {
    const { captures } = await openSiteReport({ [SETTINGS]: settings(false) });
    await waitForLastTry();
    expect(box()).toBeUndefined();
    expect(captures()).toBe(0);
    // The score has the whole card.
    expect(byTestId('hero-scores')?.parentElement?.className).not.toContain('grid-cols-2');
  });

  it('has no box for a run without the homepage', async () => {
    await openSiteReport({ [SETTINGS]: settings(false) }, { homepageReportId: null });
    expect(box()).toBeUndefined();
  });

  it('still shows a picture from the time when it had one', async () => {
    await openSiteReport(
      { [SETTINGS]: settings(false) },
      { homepageScreenshotUrl: '/uploads/screenshots/old.png' },
    );
    expect(picture()).toBe('/uploads/screenshots/old.png');
  });

  it('has no box in the PDF', async () => {
    const { paths } = await openPdf({ [SETTINGS]: settings(false) });
    expect(box()).toBeUndefined();
    expect(paths()).not.toContain(CAPTURE);
  });
});

describe('a self-hosted copy with a screenshot service', () => {
  beforeEach(isCopy);

  it('gets the picture', async () => {
    await openSiteReport({ [SETTINGS]: settings(true), [CAPTURE]: answer('/shot.png') });
    expect(picture()).toBe('/shot.png');
  });

  it('gets the picture also when the settings do not load', async () => {
    await openSiteReport({
      [SETTINGS]: { status: 500, body: { message: 'Down' } },
      [CAPTURE]: answer('/shot.png'),
    });
    expect(picture()).toBe('/shot.png');
  });
});

describe('the cloud', () => {
  it('gets the picture and asks no question about the service', async () => {
    const { paths } = await openSiteReport({ [CAPTURE]: answer('/shot.png') });
    expect(picture()).toBe('/shot.png');
    expect(paths()).not.toContain(SETTINGS);
  });

  it.each([
    ['answers without a picture', answer(null)],
    ['answers with an error', { status: 500, body: { message: 'Down' } }],
  ])('says "No screenshot" after the last try when the server %s', async (_, reply) => {
    const { captures } = await openSiteReport({ [CAPTURE]: reply });
    expect(pageText()).toMatch(LOADS);
    await waitForLastTry();
    expect(captures()).toBe(6);
    expect(pageText()).toContain('No screenshot');
    expect(pageText()).not.toMatch(LOADS);
  });

  it('shows a picture that comes after the last try', async () => {
    const streams: { onmessage?: (event: { data: string }) => void; close: () => void }[] = [];
    vi.stubGlobal(
      'EventSource',
      class {
        close = vi.fn();
        constructor() {
          streams.push(this);
        }
      },
    );
    await openSiteReport({ [CAPTURE]: answer(null) });
    await waitForLastTry();
    expect(pageText()).toContain('No screenshot');

    expect(streams).toHaveLength(1);
    expect(streams[0].close).not.toHaveBeenCalled();
    const data = JSON.stringify({ type: 'screenshot', screenshotUrl: '/late.png' });
    act(() => streams[0].onmessage?.({ data }));
    expect(picture()).toBe('/late.png');
    expect(pageText()).not.toContain('No screenshot');
  });

  it('never prints that a picture loads', async () => {
    await openPdf({ [CAPTURE]: answer(null) });
    expect(box()?.textContent).toContain('No screenshot');
    expect(pageText()).not.toMatch(LOADS);
  });

  it('prints the picture of the report', async () => {
    await openPdf({}, '/shot.png');
    expect(picture()).toBe('/shot.png');
  });
});
