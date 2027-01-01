import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  query: vi.fn(),
  loadTarget: vi.fn(),
  withAccessToken: vi.fn(),
  queryAnalytics: vi.fn(),
}));
vi.mock('../../db', () => ({ pool: { query: h.query }, db: {} }));
vi.mock('../searchConsole/liveData', async (original) => ({
  ...(await original<typeof import('../searchConsole/liveData')>()),
  loadTarget: h.loadTarget,
}));
vi.mock('../searchConsole/connections', () => ({ withAccessToken: h.withAccessToken }));
vi.mock('../searchConsole/googleClient', async (original) => ({
  ...(await original<typeof import('../searchConsole/googleClient')>()),
  queryAnalytics: h.queryAnalytics,
}));

import { GoogleApiError } from '../searchConsole/googleClient';
import { DomainNotFoundError, summaryRange } from '../searchConsole/liveData';
import { hostPageFilter } from '../searchConsole/matching';
import { collectSetupInputs, describeSetupSource } from './setupInputs';

const PAGE = { url: 'https://example.com/', excerpt: 'Home' };
const REPORT = { url: 'https://example.com/a', excerpt: 'One page' };
const TARGET = {
  propertyId: 'p1',
  siteUrl: 'sc-domain:example.com',
  filtered: false,
  connectionId: 'c1',
  connectionStatus: 'active',
  hostname: 'example.com',
};
let logs: ReturnType<typeof vi.spyOn>[];

/** One answer for each query of collectSetupInputs. */
function database(o: {
  domain?: boolean;
  consent?: boolean;
  site?: unknown[];
  report?: unknown[];
  /** The one report that the caller names. */
  named?: unknown[];
}) {
  h.query.mockImplementation(async (text: string) => {
    if (text.includes('FROM domains')) {
      const row = { hostname: 'example.com', display_name: 'Example', consent: o.consent ?? false };
      return { rows: o.domain === false ? [] : [row] };
    }
    if (text.includes('FROM site_analysis_pages')) return { rows: o.site ?? [PAGE] };
    if (text.includes('WHERE r.id =')) return { rows: o.named ?? [] };
    if (text.includes('FROM analysis_reports')) return { rows: o.report ?? [REPORT] };
    throw new Error(`unexpected query: ${text}`);
  });
}
const google = (queries: string[], country: string[]) =>
  h.queryAnalytics.mockImplementation(async (_t: string, _s: string, q: any) =>
    (q.dimensions[0] === 'query' ? queries : country).map((key) => ({
      keys: [key],
      clicks: 1,
      impressions: 2,
    })),
  );
const collect = (useSearchConsole: boolean) => collectSetupInputs('u1', 'd1', { useSearchConsole });

beforeEach(() => {
  for (const mock of Object.values(h)) mock.mockReset();
  h.loadTarget.mockResolvedValue(TARGET);
  h.withAccessToken.mockImplementation(async (_id: string, fn: any) => fn('token'));
  logs = (['warn', 'error'] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation(() => undefined),
  );
});
afterEach(() => logs.forEach((spy) => spy.mockRestore()));

describe('collectSetupInputs', () => {
  it('without consent no Search Console call is made', async () => {
    google(['coffee'], ['bgr']);
    for (const [consent, useSearchConsole] of [
      [false, false],
      [false, true],
      [true, false],
    ]) {
      database({ consent });
      const out = await collect(useSearchConsole);
      expect(out).toEqual({
        hostname: 'example.com',
        displayName: 'Example',
        pages: [PAGE],
        queries: [],
        topCountry: null,
      });
    }
    expect(h.loadTarget).not.toHaveBeenCalled();
    expect(h.withAccessToken).not.toHaveBeenCalled();
    expect(h.queryAnalytics).not.toHaveBeenCalled();
  });

  it('with consent it reads the top queries and the top country of 28 days', async () => {
    database({ consent: true });
    google(['coffee beans', 'fresh coffee'], ['bgr']);
    const out = await collect(true);
    expect(out.queries).toEqual(['coffee beans', 'fresh coffee']);
    expect(out.topCountry).toBe('BG');
    const { start, end } = summaryRange();
    const base = { startDate: start, endDate: end, scope: 'overall' };
    const calls = h.queryAnalytics.mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls).toContainEqual([
      'token',
      TARGET.siteUrl,
      { ...base, dimensions: ['query'], rowLimit: 100 },
    ]);
    expect(calls).toContainEqual([
      'token',
      TARGET.siteUrl,
      { ...base, dimensions: ['country'], rowLimit: 1 },
    ]);
  });

  it('a property that covers more hosts is filtered by the host in both calls', async () => {
    database({ consent: true });
    h.loadTarget.mockResolvedValue({ ...TARGET, filtered: true, hostname: 'shop.example.com' });
    google(['coffee'], ['bgr']);
    await collect(true);
    expect(h.queryAnalytics).toHaveBeenCalledTimes(2);
    for (const [, , q] of h.queryAnalytics.mock.calls) {
      expect(q.pageRegex).toBe(hostPageFilter('shop.example.com'));
    }
  });

  it('a Google error leaves queries empty and does not fail', async () => {
    database({ consent: true });
    google(['a private query'], ['bgr']);
    const answered = h.queryAnalytics.getMockImplementation()!;
    h.queryAnalytics.mockImplementation(async (t: string, s: string, q: any) => {
      if (q.dimensions[0] === 'country') throw new GoogleApiError(403, 'a private query');
      return answered(t, s, q);
    });
    const out = await collect(true);
    expect(out).toMatchObject({ pages: [PAGE], queries: [], topCountry: null });
    const logged = logs.flatMap((spy) => spy.mock.calls).join(' ');
    expect(logged).toContain('GoogleApiError 403');
    expect(logged).not.toContain('a private query');
  });

  it.each([['no_property'], [{ ...TARGET, connectionStatus: 'revoked' }]])(
    'makes no Google call for %j',
    async (target) => {
      database({ consent: true });
      h.loadTarget.mockResolvedValue(target);
      expect((await collect(true)).queries).toEqual([]);
      expect(h.withAccessToken).not.toHaveBeenCalled();
    },
  );

  it('uses the latest page report when the site analysis gives no page', async () => {
    database({ site: [] });
    expect((await collect(false)).pages).toEqual([REPORT]);
    const [, params] = h.query.mock.calls.find(([t]) => t.includes('FROM analysis_reports r'))!;
    const pattern = new RegExp(params[1], 'i');
    expect(params[0]).toBe('u1');
    for (const url of [
      'https://example.com',
      'http://www.example.com/a',
      'https://EXAMPLE.com?x',
    ]) {
      expect(url).toMatch(pattern);
    }
    for (const url of [
      'https://example.com.evil.net/',
      'https://shop.example.com/',
      'https://exampleXcom/',
      'https://example.com@evil.net/',
    ]) {
      expect(url).not.toMatch(pattern);
    }
  });

  it('with a report id it reads that page and no other', async () => {
    database({
      named: [{ url: 'https://example.com/named', excerpt: 'Named', day: '2026-12-30' }],
    });
    const inputs = await collectSetupInputs('u1', 'd1', {
      useSearchConsole: false,
      reportId: 'r1',
    });
    expect(inputs.pages).toEqual([{ url: 'https://example.com/named', excerpt: 'Named' }]);
    expect(
      h.query.mock.calls.find(([text]) => text.includes('WHERE r.id ='))![1].slice(0, 2),
    ).toEqual(['r1', 'u1']);
  });

  it('when the named report is gone it reads the pages of the site', async () => {
    database({ named: [] });
    const inputs = await collectSetupInputs('u1', 'd1', {
      useSearchConsole: false,
      reportId: 'r1',
    });
    expect(inputs.pages).toEqual([PAGE]);
  });

  it('reads only the chosen pages', async () => {
    database({ site: [PAGE] });
    const out = await collectSetupInputs('u1', 'd1', {
      useSearchConsole: false,
      pages: [PAGE.url],
    });
    expect(out.pages).toEqual([PAGE]);
    const [, params] = h.query.mock.calls.find(([t]) => t.includes('FROM site_analysis_pages'))!;
    expect(params).toContainEqual([PAGE.url]);
  });

  it('a page that the scan has twice takes no place of another chosen page', async () => {
    const other = { ...PAGE, url: 'https://example.com/other' };
    database({ site: [PAGE, PAGE, other] });
    const out = await collectSetupInputs('u1', 'd1', {
      useSearchConsole: false,
      pages: [PAGE.url, other.url],
    });
    expect(out.pages).toEqual([PAGE, other]);
    const [, params] = h.query.mock.calls.find(([t]) => t.includes('FROM site_analysis_pages'))!;
    // LIMIT NULL is no limit: the choice has at most 10 pages already.
    expect(params[2]).toBeNull();
  });

  it('gives no page when the chosen pages are gone, and never falls back to a report', async () => {
    database({ consent: true, site: [], report: [REPORT] });
    const out = await collectSetupInputs('u1', 'd1', {
      useSearchConsole: true,
      pages: ['https://example.com/gone'],
    });
    expect(out.pages).toEqual([]);
    expect(h.query.mock.calls.some(([t]) => t.includes('FROM analysis_reports r'))).toBe(false);
    expect(h.loadTarget).not.toHaveBeenCalled();
  });

  it('reads no Search Console data when there is no page', async () => {
    database({ consent: true, site: [], report: [] });
    google(['coffee'], ['bgr']);
    expect(await collect(true)).toMatchObject({ pages: [], queries: [], topCountry: null });
    expect(h.loadTarget).not.toHaveBeenCalled();
    expect(h.withAccessToken).not.toHaveBeenCalled();
  });

  it('reads Search Console when only a page report exists', async () => {
    database({ consent: true, site: [] });
    google(['coffee'], ['bgr']);
    expect(await collect(true)).toMatchObject({ pages: [REPORT], queries: ['coffee'] });
  });

  it('throws for a domain that is not a live domain of the user', async () => {
    database({ domain: false });
    await expect(collect(true)).rejects.toThrow(DomainNotFoundError);
    expect(h.loadTarget).not.toHaveBeenCalled();
  });
});

describe('describeSetupSource', () => {
  const describeSource = () => describeSetupSource('u1', 'd1');
  const dated = (page: { url: string; excerpt: string }, day: string) => ({ ...page, day });

  it('names the pages and the day of the newest site analysis', async () => {
    const second = { url: 'https://example.com/pricing', excerpt: 'Prices' };
    database({ site: [dated(PAGE, '2026-12-12'), dated(second, '2026-12-12')] });
    expect(await describeSource()).toEqual({
      kind: 'site_analysis',
      day: '2026-12-12',
      pages: ['https://example.com/', 'https://example.com/pricing'],
    });
  });

  it('names each address once and reads no page text', async () => {
    database({ site: [dated(PAGE, '2026-12-12'), dated(PAGE, '2026-12-12')] });
    expect((await describeSource()).pages).toEqual([PAGE.url]);
    const [text] = h.query.mock.calls.find(([t]) => t.includes('FROM site_analysis_pages'))!;
    expect(text).not.toContain('left(');
  });

  it('names the page report when there is no site analysis', async () => {
    database({ site: [], report: [dated(REPORT, '2026-12-10')] });
    expect(await describeSource()).toEqual({
      kind: 'page_report',
      day: '2026-12-10',
      pages: ['https://example.com/a'],
    });
  });

  it('says none when there is no scan', async () => {
    database({ site: [], report: [] });
    expect(await describeSource()).toEqual({ kind: 'none', day: null, pages: [] });
  });

  it('never reads Search Console', async () => {
    database({ consent: true });
    await describeSource();
    expect(h.loadTarget).not.toHaveBeenCalled();
  });

  it('throws for a domain that is not a live domain of the user', async () => {
    database({ domain: false });
    await expect(describeSource()).rejects.toThrow(DomainNotFoundError);
  });

  it('the day of the scan does not go into the setup inputs', async () => {
    database({ site: [dated(PAGE, '2026-12-12')] });
    expect((await collect(false)).pages).toEqual([PAGE]);
  });
});
