import { describe, it, expect, vi, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';

/**
 * The 28-day Search Console summary. The database is the in-memory fake, so
 * the real joins run. Google and the token lookup are mocked.
 */

const h = vi.hoisted(() => ({
  queryAnalytics: vi.fn(),
  withAccessToken: vi.fn(),
  caps: { dateWithAi: true, pageWithAi: true, pageFilterWithAi: true },
}));

vi.mock('drizzle-orm', async () => ({
  ...(await vi.importActual<object>('drizzle-orm')),
  ...(await import('../../tests/helpers/fakeDrizzle')).fakeOperators,
}));
vi.mock('../../db', async () => ({
  db: (await import('../../tests/helpers/fakeDrizzle')).fakeDb.db,
}));
vi.mock('./googleClient', async () => {
  const actual = await vi.importActual<typeof import('./googleClient')>('./googleClient');
  return { ...actual, queryAnalytics: h.queryAnalytics, GSC_CAPABILITIES: h.caps };
});
vi.mock('./connections', () => ({ withAccessToken: h.withAccessToken }));

import { fakeDb } from '../../tests/helpers/fakeDrizzle';
import { domains } from '@shared/schemas/domains';
import { findings } from '@shared/schemas/findings';
import {
  searchConsoleConnections as connections,
  searchConsoleProperties as properties,
  searchConsoleDomainLinks as links,
} from '@shared/schemas/searchConsole';
import { GoogleApiError, GrantRevokedError } from './googleClient';
import { hostPageFilter } from './matching';
import {
  DomainNotFoundError,
  getSummary,
  clearSummaryCache,
  readPageImpressions,
  summaryRange,
} from './liveData';

const NOW = new Date('2026-12-10T12:00:00Z');
const USER = randomUUID();
const OTHER = randomUUID();

let domainId: string;

function seedAll(opts: { filtered?: boolean; connectionStatus?: string } = {}) {
  const d = fakeDb.seed(domains, { userId: USER, hostname: 'example.com', archivedAt: null });
  const c = fakeDb.seed(connections, { userId: USER, status: opts.connectionStatus ?? 'active' });
  const p = fakeDb.seed(properties, {
    connectionId: c.id,
    userId: USER,
    siteUrl: 'sc-domain:example.com',
    permissionLevel: 'siteOwner',
  });
  fakeDb.seed(links, { domainId: d.id, propertyId: p.id, filtered: opts.filtered ?? false });
  domainId = d.id as string;
}

function seedFinding(over: Record<string, unknown> = {}) {
  return fakeDb.seed(findings, {
    userId: USER,
    ownerKey: `domain:${domainId}`,
    fingerprint: randomUUID(),
    status: 'open',
    primaryUrl: 'https://example.com/a',
    lastSeenAt: new Date('2026-12-01T00:00:00Z'),
    lastSeenReportId: null,
    ...over,
  });
}

beforeEach(() => {
  fakeDb.reset();
  clearSummaryCache();
  h.caps.pageFilterWithAi = true;
  h.queryAnalytics.mockReset();
  h.withAccessToken.mockReset().mockImplementation(async (_id: string, fn: any) => fn('token'));
});

/** Answers the AI query (generativeAi) and the pages query by their scope. */
function google(ai: any[], pages: any[]) {
  h.queryAnalytics.mockImplementation(async (_t: string, _s: string, q: any) =>
    q.scope === 'generativeAi' ? ai : pages,
  );
}

const aiCall = () => h.queryAnalytics.mock.calls.find((c) => c[2].scope === 'generativeAi')!;
const pagesCall = () => h.queryAnalytics.mock.calls.find((c) => c[2].scope === 'overall')!;

describe('summaryRange', () => {
  it('ends 3 days before today (UTC) and spans 28 days inclusive', () => {
    expect(summaryRange(NOW)).toEqual({ start: '2026-11-10', end: '2026-12-07' });
  });
});

describe('getSummary', () => {
  it('reads AI totals with scope generativeAi and no dimensions', async () => {
    seedAll();
    google([{ keys: [], clicks: 7, impressions: 90 }], []);
    const out = await getSummary(USER, domainId, NOW);
    expect(out.status).toBe('ok');
    expect(out.ai).toEqual({ clicks: 7, impressions: 90 });
    expect(out.property).toBe('sc-domain:example.com');
    expect(out.filtered).toBe(false);
    expect(out.range).toEqual({ start: '2026-11-10', end: '2026-12-07' });
    expect(aiCall()[1]).toBe('sc-domain:example.com');
    expect(aiCall()[2]).toMatchObject({ startDate: '2026-11-10', endDate: '2026-12-07' });
    expect(aiCall()[2].dimensions).toBeUndefined();
    expect(aiCall()[2].pageRegex).toBeUndefined();
  });

  it('reports zero AI totals when Google returns no rows', async () => {
    seedAll();
    google([], []);
    const out = await getSummary(USER, domainId, NOW);
    expect(out.ai).toEqual({ clicks: 0, impressions: 0 });
  });

  it('sends the host page filter on both queries when the link is filtered and Google supports it', async () => {
    seedAll({ filtered: true });
    h.caps.pageFilterWithAi = true;
    google([], []);
    const out = await getSummary(USER, domainId, NOW);
    const filter = hostPageFilter('example.com');
    expect(h.queryAnalytics).toHaveBeenCalledTimes(2);
    for (const call of h.queryAnalytics.mock.calls) expect(call[2].pageRegex).toBe(filter);
    expect(out.filtered).toBe(true);
    expect(out.aiScopeWholeProperty).toBeUndefined();
  });

  it('reads AI totals for the whole property when filtering is unsupported with AI', async () => {
    seedAll({ filtered: true });
    h.caps.pageFilterWithAi = false;
    google([{ keys: [], clicks: 1, impressions: 2 }], []);
    const out = await getSummary(USER, domainId, NOW);
    expect(aiCall()[2].pageRegex).toBeUndefined();
    expect(pagesCall()[2].pageRegex).toBe(hostPageFilter('example.com'));
    expect(out.aiScopeWholeProperty).toBe(true);
    expect(out.ai).toEqual({ clicks: 1, impressions: 2 });
  });

  it('does not flag the whole property when the link is not filtered', async () => {
    seedAll({ filtered: false });
    google([], []);
    const out = await getSummary(USER, domainId, NOW);
    expect(out.aiScopeWholeProperty).toBeUndefined();
    expect(pagesCall()[2].pageRegex).toBeUndefined();
  });

  it('asks for pages with scope overall, dimension page and rowLimit 1000', async () => {
    seedAll();
    google([], []);
    await getSummary(USER, domainId, NOW);
    expect(pagesCall()[2]).toMatchObject({ dimensions: ['page'], rowLimit: 1000 });
  });

  describe('pages join', () => {
    it('keeps pages with open or regressed findings, counts them, sorts by clicks', async () => {
      seedAll();
      seedFinding({ primaryUrl: 'https://example.com/a', status: 'open' });
      seedFinding({ primaryUrl: 'https://example.com/a', status: 'regressed' });
      seedFinding({ primaryUrl: 'https://example.com/a', status: 'fixed' });
      seedFinding({ primaryUrl: 'https://example.com/b', status: 'open' });
      seedFinding({ primaryUrl: 'https://example.com/c', status: 'fixed' });
      google(
        [],
        [
          { keys: ['https://example.com/a'], clicks: 5, impressions: 50 },
          { keys: ['https://example.com/b'], clicks: 9, impressions: 20 },
          { keys: ['https://example.com/c'], clicks: 100, impressions: 200 },
          { keys: ['https://example.com/none'], clicks: 50, impressions: 80 },
        ],
      );
      const out = await getSummary(USER, domainId, NOW);
      expect(out.noFindings).toBeUndefined();
      expect(out.pages).toEqual([
        { url: 'https://example.com/b', clicks: 9, impressions: 20, openIssues: 1 },
        { url: 'https://example.com/a', clicks: 5, impressions: 50, openIssues: 2 },
      ]);
    });

    it('flags web traffic even when no page with traffic has open issues', async () => {
      seedAll();
      seedFinding({ primaryUrl: 'https://example.com/a', status: 'fixed' });
      google([], [{ keys: ['https://example.com/a'], clicks: 5, impressions: 50 }]);
      const out = await getSummary(USER, domainId, NOW);
      expect(out.pages).toEqual([]);
      expect(out.hasWebTraffic).toBe(true);
    });

    it('does not flag web traffic when Google has no page rows', async () => {
      seedAll();
      google([], []);
      const out = await getSummary(USER, domainId, NOW);
      expect(out.hasWebTraffic).toBeUndefined();
    });

    it('joins by normalized URL (tracking params, trailing slash, hash, case, www, scheme)', async () => {
      seedAll();
      seedFinding({ primaryUrl: 'https://www.Example.com/guide/?utm_source=x#top' });
      google([], [{ keys: ['http://example.com/guide'], clicks: 3, impressions: 4 }]);
      const out = await getSummary(USER, domainId, NOW);
      expect(out.pages).toEqual([
        { url: 'http://example.com/guide', clicks: 3, impressions: 4, openIssues: 1 },
      ]);
    });

    it('ignores findings of another owner key', async () => {
      seedAll();
      seedFinding({ ownerKey: `domain:${randomUUID()}` });
      seedFinding({ primaryUrl: 'https://example.com/b' });
      google([], [{ keys: ['https://example.com/a'], clicks: 3, impressions: 4 }]);
      const out = await getSummary(USER, domainId, NOW);
      expect(out.pages).toEqual([]);
      expect(out.noFindings).toBeUndefined();
    });

    it('limits the list to 20 pages', async () => {
      seedAll();
      const rows = [];
      for (let i = 0; i < 25; i++) {
        seedFinding({ primaryUrl: `https://example.com/p${i}` });
        rows.push({ keys: [`https://example.com/p${i}`], clicks: i, impressions: 1 });
      }
      google([], rows);
      const out = await getSummary(USER, domainId, NOW);
      expect(out.pages).toHaveLength(20);
      expect(out.pages![0].clicks).toBe(24);
      expect(out.pages![19].clicks).toBe(5);
    });

    it('sets reportId from the latest finding of the page that has one', async () => {
      seedAll();
      const older = randomUUID();
      const newer = randomUUID();
      seedFinding({ lastSeenAt: new Date('2026-11-01T00:00:00Z'), lastSeenReportId: older });
      seedFinding({
        status: 'fixed',
        lastSeenAt: new Date('2026-12-05T00:00:00Z'),
        lastSeenReportId: newer,
      });
      seedFinding({ lastSeenAt: new Date('2026-12-08T00:00:00Z'), lastSeenReportId: null });
      google([], [{ keys: ['https://example.com/a'], clicks: 1, impressions: 1 }]);
      const out = await getSummary(USER, domainId, NOW);
      expect(out.pages![0].reportId).toBe(newer);
    });

    it('omits reportId when no finding of the page links a report', async () => {
      seedAll();
      seedFinding();
      google([], [{ keys: ['https://example.com/a'], clicks: 1, impressions: 1 }]);
      const out = await getSummary(USER, domainId, NOW);
      expect('reportId' in out.pages![0]).toBe(false);
    });

    it('with no findings at all lists the top 20 by clicks and sets noFindings', async () => {
      seedAll();
      const rows = [];
      for (let i = 0; i < 25; i++) {
        rows.push({ keys: [`https://example.com/p${i}`], clicks: i, impressions: 1 });
      }
      google([], rows);
      const out = await getSummary(USER, domainId, NOW);
      expect(out.noFindings).toBe(true);
      expect(out.pages).toHaveLength(20);
      expect(out.pages![0]).toEqual({
        url: 'https://example.com/p24',
        clicks: 24,
        impressions: 1,
        openIssues: 0,
      });
    });

    it('does not set noFindings when the domain only has fixed findings', async () => {
      seedAll();
      seedFinding({ status: 'fixed' });
      google([], [{ keys: ['https://example.com/a'], clicks: 1, impressions: 1 }]);
      const out = await getSummary(USER, domainId, NOW);
      expect(out.noFindings).toBeUndefined();
      expect(out.pages).toEqual([]);
    });
  });

  describe('cache', () => {
    it('does not call Google again within 12 hours', async () => {
      seedAll();
      google([{ keys: [], clicks: 1, impressions: 1 }], []);
      await getSummary(USER, domainId, NOW);
      expect(h.queryAnalytics).toHaveBeenCalledTimes(2);
      const again = await getSummary(USER, domainId, NOW);
      expect(h.queryAnalytics).toHaveBeenCalledTimes(2);
      expect(again.ai).toEqual({ clicks: 1, impressions: 1 });
      expect(h.withAccessToken).toHaveBeenCalledTimes(1);
    });

    it('caches Google answers, not the findings join', async () => {
      seedAll();
      const f = seedFinding();
      google([], [{ keys: ['https://example.com/a'], clicks: 1, impressions: 1 }]);
      const first = await getSummary(USER, domainId, NOW);
      expect(first.pages).toHaveLength(1);
      f.status = 'fixed';
      const second = await getSummary(USER, domainId, NOW);
      expect(h.queryAnalytics).toHaveBeenCalledTimes(2);
      expect(second.pages).toEqual([]);
    });

    it('asks Google again on a later range end', async () => {
      seedAll();
      google([], []);
      await getSummary(USER, domainId, NOW);
      await getSummary(USER, domainId, new Date('2026-12-11T12:00:00Z'));
      expect(h.queryAnalytics).toHaveBeenCalledTimes(4);
    });

    it('keys the AI answer by the filter actually sent', async () => {
      seedAll({ filtered: true });
      google([], []);
      h.caps.pageFilterWithAi = false;
      await getSummary(USER, domainId, NOW);
      h.queryAnalytics.mockClear();
      h.caps.pageFilterWithAi = true;
      await getSummary(USER, domainId, NOW);
      // The pages answer is cached. The AI answer is new because it now carries a filter.
      expect(h.queryAnalytics).toHaveBeenCalledTimes(1);
      expect(aiCall()[2].pageRegex).toBe(hostPageFilter('example.com'));
    });

    it('does not cache a GenReady-side error', async () => {
      seedAll();
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      h.queryAnalytics.mockRejectedValue(new TypeError('boom'));
      const failed = await getSummary(USER, domainId, NOW);
      expect(failed.status).toBe('error');
      google([], []);
      const ok = await getSummary(USER, domainId, NOW);
      expect(ok.status).toBe('ok');
    });

    it('remembers a Google error for 5 minutes and does not ask Google again meanwhile', async () => {
      seedAll();
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const t0 = Date.now();
      const clock = vi.spyOn(Date, 'now').mockReturnValue(t0);
      h.queryAnalytics.mockRejectedValue(new GoogleApiError(500, 'boom'));
      expect((await getSummary(USER, domainId, NOW)).status).toBe('error');
      const calls = h.queryAnalytics.mock.calls.length;
      google([], []);

      clock.mockReturnValue(t0 + 4 * 60 * 1000);
      expect((await getSummary(USER, domainId, NOW)).status).toBe('error');
      expect(h.queryAnalytics.mock.calls.length).toBe(calls);
      expect(h.withAccessToken).toHaveBeenCalledTimes(1);

      clock.mockReturnValue(t0 + 6 * 60 * 1000);
      expect((await getSummary(USER, domainId, NOW)).status).toBe('ok');
      clock.mockRestore();
    });
  });

  describe('failure states', () => {
    it('returns no_property when the domain has no link', async () => {
      const d = fakeDb.seed(domains, { userId: USER, hostname: 'example.com', archivedAt: null });
      const out = await getSummary(USER, d.id as string, NOW);
      expect(out).toEqual({ status: 'no_property', range: summaryRange(NOW) });
      expect(h.queryAnalytics).not.toHaveBeenCalled();
    });

    it('returns revoked without calling Google when the connection is revoked', async () => {
      seedAll({ connectionStatus: 'revoked' });
      const out = await getSummary(USER, domainId, NOW);
      expect(out.status).toBe('revoked');
      expect(out.range).toEqual(summaryRange(NOW));
      expect(h.queryAnalytics).not.toHaveBeenCalled();
      expect(h.withAccessToken).not.toHaveBeenCalled();
    });

    it('returns revoked when Google revokes the grant during the call, and does not cache it', async () => {
      seedAll();
      h.withAccessToken.mockRejectedValueOnce(new GrantRevokedError());
      const out = await getSummary(USER, domainId, NOW);
      expect(out.status).toBe('revoked');
      google([], []);
      expect((await getSummary(USER, domainId, NOW)).status).toBe('ok');
    });

    it('returns error on a GoogleApiError and does not throw', async () => {
      seedAll();
      h.queryAnalytics.mockRejectedValue(new GoogleApiError(403, 'forbidden-secret-text'));
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const out = await getSummary(USER, domainId, NOW);
      expect(out.status).toBe('error');
      expect(out.range).toEqual(summaryRange(NOW));
      expect(out.ai).toBeUndefined();
      const logged = warn.mock.calls.flat().join(' ');
      expect(logged).toContain('GoogleApiError 403');
      expect(logged).not.toContain('forbidden-secret-text');
      warn.mockRestore();
    });

    it('returns error on any other error', async () => {
      seedAll();
      h.queryAnalytics.mockRejectedValue(new TypeError('x is not a function'));
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const out = await getSummary(USER, domainId, NOW);
      expect(out.status).toBe('error');
    });

    it('throws DomainNotFoundError for a missing, archived or foreign domain', async () => {
      seedAll();
      await expect(getSummary(USER, randomUUID(), NOW)).rejects.toBeInstanceOf(DomainNotFoundError);
      await expect(getSummary(OTHER, domainId, NOW)).rejects.toBeInstanceOf(DomainNotFoundError);
      const archived = fakeDb.seed(domains, {
        userId: USER,
        hostname: 'old.com',
        archivedAt: new Date(),
      });
      await expect(getSummary(USER, archived.id as string, NOW)).rejects.toBeInstanceOf(
        DomainNotFoundError,
      );
    });
  });
});

describe('readPageImpressions', () => {
  const PAGE = 'https://example.com/new-page';

  it('sends a page equals filter and sums impressions', async () => {
    seedAll();
    h.queryAnalytics.mockResolvedValue([
      { keys: [], clicks: 2, impressions: 30 },
      { keys: [], clicks: 1, impressions: 12 },
    ]);
    expect(await readPageImpressions(USER, domainId, PAGE, '2026-11-20', '2026-12-18')).toBe(42);
    expect(h.queryAnalytics).toHaveBeenCalledTimes(1);
    const [token, siteUrl, query] = h.queryAnalytics.mock.calls[0]!;
    expect(token).toBe('token');
    expect(siteUrl).toBe('sc-domain:example.com');
    expect(query).toMatchObject({
      startDate: '2026-11-20',
      endDate: '2026-12-18',
      scope: 'overall',
      pageEquals: PAGE,
    });
    expect(query.pageRegex).toBeUndefined();
  });

  it('gives 0 when Google has no row for the page', async () => {
    seedAll();
    h.queryAnalytics.mockResolvedValue([]);
    expect(await readPageImpressions(USER, domainId, PAGE, '2026-11-20', '2026-12-18')).toBe(0);
  });

  it('gives null without a property, for another user, and for a revoked connection', async () => {
    const d = fakeDb.seed(domains, { userId: USER, hostname: 'example.com', archivedAt: null });
    expect(await readPageImpressions(USER, d.id as string, PAGE, '2026-11-20', '2026-12-18')).toBe(
      null,
    );
    fakeDb.reset();
    seedAll();
    expect(await readPageImpressions(OTHER, domainId, PAGE, '2026-11-20', '2026-12-18')).toBe(null);
    fakeDb.reset();
    seedAll({ connectionStatus: 'revoked' });
    expect(await readPageImpressions(USER, domainId, PAGE, '2026-11-20', '2026-12-18')).toBe(null);
    expect(h.queryAnalytics).not.toHaveBeenCalled();
  });

  it('gives null on any error and logs nothing that holds the URL', async () => {
    seedAll();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    h.queryAnalytics.mockRejectedValue(new GoogleApiError(500, `failed for ${PAGE}`));
    expect(await readPageImpressions(USER, domainId, PAGE, '2026-11-20', '2026-12-18')).toBe(null);
    h.queryAnalytics.mockRejectedValue(new GrantRevokedError());
    expect(await readPageImpressions(USER, domainId, PAGE, '2026-11-20', '2026-12-18')).toBe(null);
    for (const call of [...warn.mock.calls, ...error.mock.calls]) {
      expect(String(call[0])).not.toContain('example.com/new-page');
    }
    warn.mockRestore();
    error.mockRestore();
  });
});
