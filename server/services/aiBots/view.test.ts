import { describe, it, expect, vi, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';

/**
 * The data of the screen. The database is the in-memory fake, so the real joins and owner checks
 * run. The fake has no GROUP BY, so the sum of the page rows is a copy in JavaScript here.
 * server/tests/aiBotView.db.test.ts runs the real one.
 */
vi.mock('drizzle-orm', async () => ({
  ...(await vi.importActual<object>('drizzle-orm')),
  ...(await import('../../tests/helpers/fakeDrizzle')).fakeOperators,
}));
vi.mock('../../db', async () => ({
  db: (await import('../../tests/helpers/fakeDrizzle')).fakeDb.db,
}));
const sums = vi.hoisted(() => ({ sumPageRows: vi.fn() }));
vi.mock('./pageSums', () => sums);
// The real functions, with a record of the calls.
vi.mock('../findings/pageFindings', { spy: true });

import { fakeDb } from '../../tests/helpers/fakeDrizzle';
import {
  aiBotDaily,
  aiBotIntentionalBlocks,
  aiBotPageDaily,
  aiBotSites,
  cloudflareConnections,
  cloudflareDomainLinks,
  cloudflareZones,
  type AiBotDailyRow,
  type AiBotPageDailyRow,
} from '@shared/schemas/aiBots';
import { domains, siteAnalyses, siteAnalysisPages } from '@shared/schemas/domains';
import { findings } from '@shared/schemas/findings';
import { analysisReports } from '@shared/schemas/reports';
import { scannedPageKeys } from '../findings/pageFindings';
import { DomainNotFoundError } from '../searchConsole/liveData';
import type { PageSum, PageSumQuery } from './pageSums';
import { UnknownBotError, getAiBotView, refusalOf, setIntentionalBlock, warningsOf } from './view';

type Row = Record<string, unknown>;

const NOW = new Date('2026-12-23T12:00:00Z');
const LAST_DAY = '2026-12-22';
const LONG_AGO = new Date('2026-12-01T02:00:00Z');
const minutesAgo = (n: number) => new Date(NOW.getTime() - n * 60_000);
const USER = randomUUID();
const OTHER = randomUUID();

const day = (over: Partial<AiBotDailyRow> = {}): AiBotDailyRow => ({
  domainId: 'd',
  source: 'cloudflare',
  date: LAST_DAY,
  bot: 'OAI-SearchBot',
  read: 0,
  refusedCloudflare: 0,
  refusedServer: 0,
  refusedStatus: null,
  notFound: 0,
  serverError: 0,
  unconfirmed: 0,
  estimated: false,
  ...over,
});
const refused = (visits: number, over: Partial<AiBotDailyRow> = {}) =>
  day({ refusedCloudflare: visits, refusedStatus: 403, ...over });

function sumLikeSql(q: PageSumQuery): PageSum[] {
  const rows = (fakeDb.rows(aiBotPageDaily) as unknown as AiBotPageDailyRow[]).filter(
    (r) =>
      r.domainId === q.domainId &&
      r.source === q.source &&
      q.bots.includes(r.bot) &&
      r.outcome !== 'refused' &&
      r.date >= q.range.start &&
      r.date <= q.range.end,
  );
  const visitsOf = (list: AiBotPageDailyRow[]) => list.reduce((n, r) => n + r.visits, 0);
  const lastDay = (list: AiBotPageDailyRow[]) =>
    list
      .map((r) => r.date)
      .sort()
      .at(-1) ?? null;
  return [...new Set(rows.map((r) => r.path))]
    .map((path) => {
      const own = rows.filter((r) => r.path === path);
      const errors = own.filter((r) => r.outcome !== 'read');
      const lastErrorDay = lastDay(errors);
      const onLastDay = errors.filter((r) => r.date === lastErrorDay);
      const [worst] = [...new Set(onLastDay.map((r) => r.status))]
        .map((status) => ({
          status,
          visits: visitsOf(onLastDay.filter((r) => r.status === status)),
        }))
        .sort((a, b) => b.visits - a.visits || a.status - b.status);
      return {
        path,
        visits: visitsOf(own),
        bots: [...new Set(own.map((r) => r.bot))],
        lastReadDay: lastDay(own.filter((r) => r.outcome === 'read')),
        lastErrorDay,
        errorStatus: worst?.status ?? null,
        errorVisits: worst?.visits ?? null,
      };
    })
    .sort((a, b) => b.visits - a.visits);
}

beforeEach(() => {
  fakeDb.reset();
  sums.sumPageRows.mockReset().mockImplementation(async (q: PageSumQuery) => sumLikeSql(q));
});

const seedDomain = (over: Row = {}) =>
  fakeDb.seed(domains, {
    userId: USER,
    hostname: 'example.com',
    verificationStatus: 'verified',
    verifiedAt: LONG_AGO,
    archivedAt: null,
    pausedAt: null,
    ...over,
  }).id as string;
const seedConnection = (over: Row = {}) =>
  fakeDb.seed(cloudflareConnections, {
    userId: USER,
    status: 'active',
    createdAt: LONG_AGO,
    updatedAt: LONG_AGO,
    ...over,
  }).id as string;
const seedZone = (connectionId: string, over: Row = {}) =>
  fakeDb.seed(cloudflareZones, {
    connectionId,
    userId: USER,
    name: 'example.com',
    listed: true,
    ...over,
  });

/** A verified site with an active connection, a loaded link and its site row. */
function seedSite(over: { domain?: Row; connection?: Row; link?: Row; site?: Row } = {}): string {
  const domainId = seedDomain(over.domain);
  const connectionId = seedConnection(over.connection);
  const zone = seedZone(connectionId);
  fakeDb.seed(cloudflareDomainLinks, {
    domainId,
    zoneRowId: zone.id,
    historyLoadedAt: LONG_AGO,
    lastSyncedDay: LAST_DAY,
    hasTraffic: true,
    lastError: null,
    ...over.link,
  });
  fakeDb.seed(aiBotSites, {
    domainId,
    source: 'cloudflare',
    robotsBlockedBots: [],
    robotsCheckedAt: NOW,
    ...over.site,
  });
  return domainId;
}
const seedDay = (domainId: string, over: Partial<AiBotDailyRow>) =>
  fakeDb.seed(aiBotDaily, day({ domainId, ...over }));
const seedPage = (domainId: string, path: string, visits: number, over: Row = {}) =>
  fakeDb.seed(aiBotPageDaily, {
    domainId,
    source: 'cloudflare',
    date: LAST_DAY,
    bot: 'OAI-SearchBot',
    path,
    status: 200,
    outcome: 'read',
    visits,
    ...over,
  });
const seedFinding = (domainId: string, primaryUrl: string, over: Row = {}) =>
  fakeDb.seed(findings, {
    userId: USER,
    ownerKey: `domain:${domainId}`,
    status: 'open',
    primaryUrl,
    lastSeenAt: NOW,
    lastSeenReportId: null,
    ...over,
  });
const seedReport = (url: string, over: Row = {}) =>
  fakeDb.seed(analysisReports, { userId: USER, url, status: 'complete', ...over });
const view = (domainId: string) => getAiBotView(USER, domainId, NOW);
const daysBefore = (n: number) =>
  new Date(Date.parse(`${LAST_DAY}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

describe('refusalOf', () => {
  it('is null without a refusal', () => {
    expect(refusalOf([day({ read: 5 })])).toBeNull();
  });

  it('names the side with more refusals over all days', () => {
    const rows = [
      refused(4),
      day({ date: daysBefore(1), refusedServer: 6, refusedStatus: 401 }),
      refused(1, { date: daysBefore(2) }),
    ];
    expect(refusalOf(rows)).toEqual({ visits: 11, by: 'server', status: 401 });
  });

  it('names Cloudflare on a tie', () => {
    const rows = [
      day({ refusedServer: 5, refusedStatus: 401 }),
      refused(5, { date: daysBefore(1) }),
    ];
    expect(refusalOf(rows)).toEqual({ visits: 10, by: 'cloudflare', status: 403 });
  });

  it('takes the status of the latest day with a refusal, in any order of the rows', () => {
    const rows = [
      refused(9, { date: daysBefore(3), refusedStatus: 429 }),
      refused(2, { date: daysBefore(1), refusedStatus: 451 }),
      day({ read: 7 }),
      refused(9, { date: daysBefore(2), refusedStatus: 403 }),
    ];
    expect(refusalOf(rows)?.status).toBe(451);
  });

  it('skips a day whose status belongs to the other side', () => {
    const rows = [
      day({ refusedCloudflare: 1, refusedServer: 3, refusedStatus: 401 }),
      refused(20, { date: daysBefore(1), refusedStatus: 403 }),
    ];
    expect(refusalOf(rows)).toEqual({ visits: 24, by: 'cloudflare', status: 403 });
  });
});

describe('warningsOf', () => {
  const ctx = { robots: [] as string[] | null, intentional: [] as string[] };

  it.each([
    ['9 of 9', 9, 0, 0],
    ['10 of 50', 10, 40, 1],
    ['10 of 51', 10, 41, 0],
  ])('%s refused', (_name, refusals, read, count) => {
    expect(warningsOf([refused(refusals, { read })], ctx)).toHaveLength(count);
  });

  it('compares with all confirmed visits of the bot, over all days', () => {
    const rows = (unconfirmed: number, serverError: number) => [
      refused(6, { read: 10, notFound: 10, unconfirmed }),
      day({ date: daysBefore(1), refusedServer: 4, refusedStatus: 401, serverError }),
    ];
    expect(warningsOf(rows(500, 20), ctx)).toEqual([
      { bot: 'OAI-SearchBot', visits: 10, status: 403, by: 'cloudflare', estimated: false },
    ]);
    expect(warningsOf(rows(0, 21), ctx)).toEqual([]);
  });

  it('gives none for a training bot and one for Googlebot', () => {
    const rows = [refused(100, { bot: 'GPTBot' }), refused(100, { bot: 'Googlebot' })];
    expect(warningsOf(rows, ctx).map((w) => w.bot)).toEqual(['Googlebot']);
  });

  it('gives none for a block in robots.txt or on purpose', () => {
    expect(warningsOf([refused(100)], { ...ctx, robots: ['OAI-SearchBot'] })).toEqual([]);
    expect(warningsOf([refused(100)], { ...ctx, intentional: ['OAI-SearchBot'] })).toEqual([]);
  });

  it('warns when robots.txt could not be read', () => {
    expect(warningsOf([refused(100)], { ...ctx, robots: null })).toHaveLength(1);
  });

  it('puts the most refused visits first and marks an estimate', () => {
    const rows = [
      refused(20),
      refused(300, { bot: 'Claude-SearchBot' }),
      refused(10, { bot: 'Claude-SearchBot', date: daysBefore(1), estimated: true }),
    ];
    expect(warningsOf(rows, ctx).map((w) => [w.bot, w.visits, w.estimated])).toEqual([
      ['Claude-SearchBot', 310, true],
      ['OAI-SearchBot', 20, false],
    ]);
  });
});

describe('getAiBotView: owner and state', () => {
  const EMPTY = {
    accessLost: false,
    syncError: false,
    historyLoading: false,
    paused: false,
    outdated: false,
    estimated: false,
    range: null,
    warnings: [],
    groups: [],
    pages: [],
    unconfirmed: 0,
  };

  it('throws for the site of another owner, an unknown and an archived one', async () => {
    const other = seedSite({ domain: { userId: OTHER } });
    const archived = seedSite({ domain: { archivedAt: NOW } });
    for (const id of [other, archived, randomUUID()]) {
      await expect(view(id)).rejects.toThrow(DomainNotFoundError);
    }
  });

  it('unverified', async () => {
    const d = seedSite({ domain: { verificationStatus: 'failed' } });
    seedDay(d, { read: 5 });
    expect(await view(d)).toEqual({ ...EMPTY, state: 'unverified' });
  });

  it('not_connected without a connection, also when another user has one', async () => {
    seedConnection({ userId: OTHER });
    expect(await view(seedDomain())).toEqual({ ...EMPTY, state: 'not_connected' });
  });

  it('no_zone with a connection and no link', async () => {
    seedConnection();
    seedConnection({ status: 'revoked' });
    expect(await view(seedDomain())).toEqual({ ...EMPTY, state: 'no_zone' });
  });

  it('no_zone with a lost access when every connection is revoked', async () => {
    seedConnection({ status: 'revoked' });
    expect(await view(seedDomain())).toEqual({ ...EMPTY, state: 'no_zone', accessLost: true });
  });

  describe('linking', () => {
    const stateOf = async (domainId: string) => (await view(domainId)).state;

    it('when a listed zone of an active connection matches the site or a parent of it', async () => {
      const connectionId = seedConnection();
      seedZone(connectionId);
      expect(await view(seedDomain())).toEqual({ ...EMPTY, state: 'linking' });
      expect(await stateOf(seedDomain({ hostname: 'blog.example.com' }))).toBe('linking');
      expect(await stateOf(seedDomain({ hostname: 'other.org' }))).toBe('no_zone');
    });

    it('not for a zone that is gone, of a revoked connection or of another user', async () => {
      seedZone(seedConnection(), { listed: false });
      seedZone(seedConnection({ status: 'revoked' }));
      seedZone(seedConnection({ userId: OTHER }), { userId: OTHER });
      expect(await stateOf(seedDomain())).toBe('no_zone');
    });

    it('for 5 minutes after the verification of the site', async () => {
      seedConnection();
      expect(await stateOf(seedDomain({ verifiedAt: minutesAgo(4) }))).toBe('linking');
      expect(await stateOf(seedDomain({ verifiedAt: minutesAgo(5) }))).toBe('no_zone');
      expect(await stateOf(seedDomain({ verifiedAt: null }))).toBe('no_zone');
    });

    it('not for a new connection without a matching zone: its zones are stored with it', async () => {
      seedZone(seedConnection({ createdAt: NOW, updatedAt: NOW }), { name: 'other.org' });
      expect(await view(seedDomain())).toEqual({ ...EMPTY, state: 'no_zone' });
    });

    it('for a new connection with a matching zone', async () => {
      seedZone(seedConnection({ createdAt: NOW, updatedAt: NOW }));
      expect(await stateOf(seedDomain())).toBe('linking');
    });

    it('never for a paused site: the job does not link it', async () => {
      seedZone(seedConnection());
      expect(await stateOf(seedDomain({ pausedAt: NOW, verifiedAt: minutesAgo(1) }))).toBe(
        'no_zone',
      );
    });

    it('never when every connection is revoked', async () => {
      seedZone(seedConnection({ status: 'revoked' }));
      expect(await view(seedDomain({ verifiedAt: minutesAgo(1) }))).toMatchObject({
        state: 'no_zone',
        accessLost: true,
      });
    });
  });

  const notLoaded = { historyLoadedAt: null, lastSyncedDay: null, hasTraffic: null };

  it('loading during a first load without rows', async () => {
    const d = seedSite({ link: notLoaded });
    expect(await view(d)).toEqual({ ...EMPTY, state: 'loading', historyLoading: true });
  });

  it('ok during a first load with rows: the range ends on the last settled day', async () => {
    const d = seedSite({ link: notLoaded });
    seedDay(d, { read: 5 });
    expect(await view(d)).toMatchObject({
      state: 'ok',
      historyLoading: true,
      range: { start: '2026-11-25', end: '2026-12-22' },
      groups: [{ group: 'search', bots: [{ bot: 'OAI-SearchBot', read: 5 }] }],
    });
    const early = await getAiBotView(USER, d, new Date('2026-12-24T01:59:00Z'));
    expect(early.range?.end).toBe('2026-12-22');
  });

  it.each([
    ['the history is loaded', {}],
    ['the load stopped on an error', { link: { ...notLoaded, lastError: 'cloudflare_error' } }],
    ['the access ended', { link: notLoaded, connection: { status: 'revoked' } }],
    ['the site is paused, so the job skips it', { link: notLoaded, domain: { pausedAt: NOW } }],
  ])('no history is loading when %s, also with stored rows', async (_name, over) => {
    const d = seedSite(over);
    seedDay(d, { read: 5 });
    expect(await view(d)).toMatchObject({ state: 'ok', historyLoading: false });
  });

  it.each([
    ['the access ended', { link: { ...notLoaded, lastError: 'access_lost' } }],
    ['the connection is revoked', { link: notLoaded, connection: { status: 'revoked' } }],
    ['the site is paused', { link: notLoaded, domain: { pausedAt: NOW } }],
  ])('old numbers of a first load that stopped because %s', async (_name, over) => {
    const d = seedSite(over);
    // 10 stored days, the newest one 14 days before the newest settled day.
    for (let i = 14; i < 24; i++) seedDay(d, { date: daysBefore(i), read: 1 });
    seedDay(d, { date: daysBefore(2), read: 100, source: 'wordpress' });
    expect(await view(d)).toMatchObject({
      state: 'ok',
      outdated: true,
      range: { start: daysBefore(41), end: daysBefore(14) },
      groups: [{ bots: [{ read: 10 }] }],
    });
  });

  it.each([
    ['cloudflare_error', false, true],
    ['sync_error', false, true],
    ['history_too_short', false, true],
    ['zone_missing', false, true],
    ['access_lost', true, false],
  ])('load_failed after a first load with %s', async (lastError, accessLost, syncError) => {
    const d = seedSite({ link: { ...notLoaded, lastError } });
    expect(await view(d)).toEqual({ ...EMPTY, state: 'load_failed', accessLost, syncError });
  });

  it('load_failed when no load can run: a revoked connection or a paused site', async () => {
    const revoked = seedSite({ link: notLoaded, connection: { status: 'revoked' } });
    expect(await view(revoked)).toMatchObject({ state: 'load_failed', accessLost: true });
    const paused = seedSite({ link: notLoaded, domain: { pausedAt: NOW } });
    expect(await view(paused)).toMatchObject({ state: 'load_failed', accessLost: false });
  });

  it('says in every state that the site is paused', async () => {
    const domain = { pausedAt: NOW };
    expect(await view(seedDomain(domain))).toEqual({
      ...EMPTY,
      state: 'not_connected',
      paused: true,
    });
    const site = seedSite({ domain });
    seedDay(site, { read: 5 });
    expect(await view(site)).toMatchObject({ state: 'ok', paused: true });
    expect(await view(seedSite())).toMatchObject({ state: 'ok', paused: false });
  });

  it('no_traffic when the site does not use the Cloudflare proxy', async () => {
    const d = seedSite({ link: { hasTraffic: false } });
    expect(await view(d)).toEqual({ ...EMPTY, state: 'no_traffic' });
  });

  it('ok with empty groups when the site has traffic and no bot came', async () => {
    const range = { start: '2026-11-25', end: '2026-12-22' };
    expect(await view(seedSite())).toEqual({ ...EMPTY, state: 'ok', range });
  });

  it.each([
    ['a revoked connection', { connection: { status: 'revoked' } }, true, false],
    ['a refused token', { link: { lastError: 'access_lost' } }, true, false],
    ['a missing zone', { link: { lastError: 'zone_missing' } }, false, true],
    ['a paused site', { domain: { pausedAt: NOW } }, false, false],
  ])('keeps the stored numbers of %s', async (_name, over, accessLost, syncError) => {
    const d = seedSite(over);
    seedDay(d, { read: 5 });
    const out = await view(d);
    expect(out).toMatchObject({ state: 'ok', accessLost, syncError });
    expect(out.groups).toHaveLength(1);
  });

  it('shows the rows of a WordPress site without a connection', async () => {
    const d = seedDomain();
    fakeDb.seed(aiBotSites, { domainId: d, source: 'wordpress', robotsCheckedAt: null });
    seedDay(d, { read: 5, source: 'wordpress' });
    expect(await view(d)).toMatchObject({ state: 'ok', groups: [{ group: 'search' }] });
  });
});

describe('getAiBotView: numbers', () => {
  const linesOf = async (domainId: string) => (await view(domainId)).groups.flatMap((g) => g.bots);

  it('sums 28 days that end on the last stored day, not on the newest row', async () => {
    const d = seedSite({ link: { lastSyncedDay: '2026-12-20' } });
    seedDay(d, { date: '2026-11-22', read: 100, unconfirmed: 100, estimated: true });
    seedDay(d, { date: '2026-11-23', read: 1, unconfirmed: 2 });
    seedDay(d, { date: '2026-12-10', read: 10, unconfirmed: 20 });
    seedDay(d, { date: '2026-12-10', bot: 'GPTBot', unconfirmed: 7 });
    const out = await view(d);
    expect(out.range).toEqual({ start: '2026-11-23', end: '2026-12-20' });
    expect(out.groups).toEqual([
      {
        group: 'search',
        bots: [
          { bot: 'OAI-SearchBot', read: 11, refused: 0, refusedBy: null, errors: 0, block: 'none' },
        ],
      },
    ]);
    expect(out.unconfirmed).toBe(29);
    expect(out.estimated).toBe(false);
  });

  it('is an estimate when one of the 28 days is one', async () => {
    const d = seedSite();
    seedDay(d, { date: daysBefore(27), read: 1, estimated: true });
    expect((await view(d)).estimated).toBe(true);
  });

  it('warns on the last 7 days of the range only', async () => {
    const d = seedSite();
    seedDay(d, refusedOn(daysBefore(7), 500));
    seedDay(d, refusedOn(daysBefore(6), 5));
    seedDay(d, refusedOn(daysBefore(0), 4));
    expect((await view(d)).warnings).toEqual([]);
    expect((await linesOf(d))[0]).toMatchObject({ refused: 509, refusedBy: 'cloudflare' });

    seedDay(d, refusedOn(daysBefore(1), 1));
    expect((await view(d)).warnings).toEqual([
      { bot: 'OAI-SearchBot', visits: 10, status: 403, by: 'cloudflare', estimated: false },
    ]);
  });

  const refusedOn = (date: string, visits: number) => ({
    date,
    refusedCloudflare: visits,
    refusedStatus: 403,
  });

  it('gives the groups and bots in the order of the catalog, with the bots that came', async () => {
    const d = seedSite();
    seedDay(d, { bot: 'bingbot', read: 9 });
    seedDay(d, { bot: 'PerplexityBot', refusedServer: 3, refusedStatus: 403 });
    seedDay(d, { bot: 'OAI-SearchBot', read: 1 });
    seedDay(d, { bot: 'ChatGPT-User', notFound: 2 });
    seedDay(d, { bot: 'ClaudeBot', unconfirmed: 50 });
    seedDay(d, { bot: 'NotInTheCatalog', read: 50 });
    expect((await view(d)).groups.map((g) => [g.group, g.bots.map((b) => b.bot)])).toEqual([
      ['answers', ['ChatGPT-User']],
      ['search', ['OAI-SearchBot', 'PerplexityBot']],
      ['engines', ['bingbot']],
    ]);
    expect((await linesOf(d)).find((b) => b.bot === 'PerplexityBot')).toEqual({
      bot: 'PerplexityBot',
      read: 0,
      refused: 3,
      refusedBy: 'server',
      errors: 0,
      block: 'none',
    });
  });

  it('counts the confirmed errors of a bot: not found and server errors', async () => {
    const d = seedSite();
    seedDay(d, { bot: 'Googlebot', notFound: 2, serverError: 3, unconfirmed: 50 });
    seedDay(d, { bot: 'Googlebot', date: daysBefore(1), serverError: 7 });
    expect(await linesOf(d)).toEqual([
      { bot: 'Googlebot', read: 0, refused: 0, refusedBy: null, errors: 12, block: 'none' },
    ]);
  });

  it.each([
    ['the last settled day', '2026-12-22', false],
    ['the day before it, as before the run of a normal night', '2026-12-21', false],
    ['an older day', '2026-12-20', true],
  ])('outdated when the range ends on %s', async (_name, lastSyncedDay, outdated) => {
    const d = seedSite({ link: { lastSyncedDay } });
    seedDay(d, { date: '2026-12-20', read: 1 });
    expect(await view(d)).toMatchObject({ range: { end: lastSyncedDay }, outdated });
  });

  it('names a block on purpose before one in robots.txt, and gives no warning for both', async () => {
    const robotsBlockedBots = ['OAI-SearchBot', 'PerplexityBot'];
    const d = seedSite({ site: { robotsBlockedBots } });
    for (const bot of [...robotsBlockedBots, 'Applebot']) {
      seedDay(d, { bot, refusedCloudflare: 50, refusedStatus: 403 });
    }
    fakeDb.seed(aiBotIntentionalBlocks, { domainId: d, bot: 'OAI-SearchBot' });
    fakeDb.seed(aiBotIntentionalBlocks, { domainId: randomUUID(), bot: 'Applebot' });
    expect((await linesOf(d)).map((b) => [b.bot, b.block])).toEqual([
      ['OAI-SearchBot', 'intentional'],
      ['PerplexityBot', 'robots'],
      ['Applebot', 'none'],
    ]);
    expect((await view(d)).warnings.map((w) => w.bot)).toEqual(['Applebot']);
  });

  it('does not use an old robots.txt list when the file could not be read', async () => {
    const d = seedSite({ site: { robotsBlockedBots: ['OAI-SearchBot'], robotsCheckedAt: null } });
    seedDay(d, { refusedCloudflare: 50, refusedStatus: 403 });
    expect((await linesOf(d))[0].block).toBe('none');
    expect((await view(d)).warnings).toHaveLength(1);
  });

  it('never adds two sources or two sites', async () => {
    const d = seedSite();
    const second = seedSite({ domain: { hostname: 'second.example' } });
    seedDay(d, { read: 1 });
    seedDay(d, { read: 10, source: 'wordpress' });
    seedDay(second, { read: 100 });
    seedPage(d, '/a', 1);
    seedPage(d, '/a', 10, { source: 'wordpress' });
    seedPage(second, '/a', 100);
    expect((await linesOf(d))[0].read).toBe(1);
    expect((await view(d)).pages).toMatchObject([{ url: 'https://example.com/a', visits: 1 }]);
  });
});

describe('getAiBotView: pages to fix first', () => {
  const pagesOf = async (domainId: string) => (await view(domainId)).pages;

  it('puts known problems first, then the unscanned pages, each with most visits first', async () => {
    const d = seedSite();
    seedPage(d, '/new', 900);
    seedPage(d, '/newer', 950);
    seedPage(d, '/issues', 5);
    seedPage(d, '/issues', 2, { bot: 'ChatGPT-User', date: daysBefore(3) });
    seedPage(d, '/gone', 6, { status: 404, outcome: 'not_found' });
    seedPage(d, '/broken', 1, { status: 503, outcome: 'server_error' });
    seedFinding(d, 'https://example.com/issues', { lastSeenReportId: 'r1' });
    seedFinding(d, 'https://example.com/issues', { status: 'regressed' });
    seedFinding(d, 'https://example.com/issues', { status: 'fixed' });
    expect(await pagesOf(d)).toEqual([
      {
        url: 'https://example.com/issues',
        visits: 7,
        bots: ['ChatGPT-User', 'OAI-SearchBot'],
        problem: { kind: 'issues', count: 2 },
        reportId: 'r1',
      },
      {
        url: 'https://example.com/gone',
        visits: 6,
        bots: ['OAI-SearchBot'],
        problem: { kind: 'status', status: 404 },
      },
      {
        url: 'https://example.com/broken',
        visits: 1,
        bots: ['OAI-SearchBot'],
        problem: { kind: 'status', status: 503 },
      },
      {
        url: 'https://example.com/newer',
        visits: 950,
        bots: ['OAI-SearchBot'],
        problem: { kind: 'not_scanned' },
      },
      {
        url: 'https://example.com/new',
        visits: 900,
        bots: ['OAI-SearchBot'],
        problem: { kind: 'not_scanned' },
      },
    ]);
  });

  it('shows at most 5 unscanned pages and 20 pages in total', async () => {
    const d = seedSite();
    for (let i = 0; i < 8; i++) seedPage(d, `/new-${i}`, 100 + i);
    const gone = (n: number, from = 0) => {
      for (let i = from; i < n; i++) {
        seedPage(d, `/gone-${i}`, 1 + i, { status: 404, outcome: 'not_found' });
      }
    };
    const kinds = async () => {
      const pages = await pagesOf(d);
      const unscanned = pages.filter((p) => p.problem.kind === 'not_scanned').length;
      return [pages.length - unscanned, unscanned];
    };
    expect(await kinds()).toEqual([0, 5]);
    gone(17);
    expect(await kinds()).toEqual([17, 3]);
    gone(25, 17);
    expect(await kinds()).toEqual([20, 0]);
    expect((await pagesOf(d))[0]).toMatchObject({ url: 'https://example.com/gone-24' });
  });

  it('leaves out clean pages: a closed finding, a page report or a site analysis page', async () => {
    const d = seedSite();
    for (const path of ['/fixed', '/reported', '/analyzed', '/failed', '/foreign', '/']) {
      seedPage(d, path, 10);
    }
    seedFinding(d, 'https://example.com/fixed', { status: 'fixed' });
    seedReport('http://www.example.com/reported/');
    seedReport('https://example.com');
    seedReport('https://example.com/failed', { status: 'failed' });
    seedReport('https://example.com/foreign', { userId: OTHER });
    const run = fakeDb.seed(siteAnalyses, { domainId: d, userId: USER });
    const page = { siteAnalysisId: run.id, status: 'complete' };
    fakeDb.seed(siteAnalysisPages, { ...page, url: 'https://example.com/analyzed' });
    fakeDb.seed(siteAnalysisPages, {
      ...page,
      url: 'https://example.com/failed',
      status: 'failed',
    });
    expect((await pagesOf(d)).map((p) => p.url).sort()).toEqual([
      'https://example.com/failed',
      'https://example.com/foreign',
    ]);
  });

  it('never counts Googlebot or Bingbot', async () => {
    const d = seedSite();
    seedPage(d, '/a', 3);
    seedPage(d, '/a', 500, { bot: 'Googlebot' });
    seedPage(d, '/b', 500, { bot: 'bingbot' });
    expect(await pagesOf(d)).toMatchObject([
      { url: 'https://example.com/a', visits: 3, bots: ['OAI-SearchBot'] },
    ]);
  });

  it('leaves out a page with refused visits only, also with open issues', async () => {
    const d = seedSite();
    seedPage(d, '/refused', 50, { status: 403, outcome: 'refused' });
    seedPage(d, '/robots.txt', 50, { status: 403, outcome: 'refused' });
    seedFinding(d, 'https://example.com/refused');
    expect(await pagesOf(d)).toEqual([]);
  });

  it('does not count refused visits, in the number, the order and the bots', async () => {
    const d = seedSite();
    seedPage(d, '/a', 1);
    seedPage(d, '/a', 500, { bot: 'Claude-SearchBot', status: 403, outcome: 'refused' });
    seedPage(d, '/b', 2);
    expect(await pagesOf(d)).toMatchObject([
      { url: 'https://example.com/b', visits: 2 },
      { url: 'https://example.com/a', visits: 1, bots: ['OAI-SearchBot'] },
    ]);
  });

  const notFound = { status: 404, outcome: 'not_found' };
  const serverError = { status: 500, outcome: 'server_error' };

  it('drops the status problem when a bot reads the page on a later day', async () => {
    const d = seedSite();
    for (const path of ['/clean', '/issues', '/new']) {
      seedPage(d, path, 50, { ...notFound, date: daysBefore(2) });
      seedPage(d, path, 1, { bot: 'ChatGPT-User', date: daysBefore(1) });
    }
    seedReport('https://example.com/clean');
    seedFinding(d, 'https://example.com/issues');
    expect(await pagesOf(d)).toMatchObject([
      { url: 'https://example.com/issues', visits: 51, problem: { kind: 'issues', count: 1 } },
      { url: 'https://example.com/new', visits: 51, problem: { kind: 'not_scanned' } },
    ]);
  });

  it('keeps the status problem after an older read, a read on the same day and a refusal', async () => {
    const d = seedSite();
    seedPage(d, '/older-read', 900, { date: daysBefore(3) });
    seedPage(d, '/older-read', 1, { ...serverError, date: daysBefore(2) });
    seedPage(d, '/same-day', 800, { date: daysBefore(2) });
    seedPage(d, '/same-day', 1, { ...notFound, date: daysBefore(2) });
    seedPage(d, '/refused-later', 700, { ...notFound, date: daysBefore(2) });
    seedPage(d, '/refused-later', 9, { status: 403, outcome: 'refused' });
    expect((await pagesOf(d)).map((p) => [p.visits, p.problem])).toEqual([
      [901, { kind: 'status', status: 500 }],
      [801, { kind: 'status', status: 404 }],
      [700, { kind: 'status', status: 404 }],
    ]);
  });

  it('shows the status of the latest day with an error, then the one with more visits', async () => {
    const d = seedSite();
    seedPage(d, '/latest', 90, { ...notFound, date: daysBefore(1) });
    seedPage(d, '/latest', 1, serverError);
    seedPage(d, '/tie', 3, notFound);
    seedPage(d, '/tie', 2, serverError);
    seedPage(d, '/tie', 2, { ...serverError, bot: 'ChatGPT-User' });
    seedPage(d, '/tie', 50, { status: 410, outcome: 'not_found', date: daysBefore(1) });
    seedFinding(d, 'https://example.com/tie');
    expect((await pagesOf(d)).map((p) => [p.url, p.problem])).toEqual([
      ['https://example.com/latest', { kind: 'status', status: 500 }],
      ['https://example.com/tie', { kind: 'status', status: 500 }],
    ]);
  });

  it('looks at both forms of a page for the last error and the last read', async () => {
    const d = seedSite();
    seedPage(d, '/fixed', 5, { ...notFound, date: daysBefore(2) });
    seedPage(d, '/fixed/', 1, { date: daysBefore(1) });
    seedReport('https://example.com/fixed');
    seedPage(d, '/broken', 5, { ...notFound, date: daysBefore(2) });
    seedPage(d, '/broken/', 1, { ...serverError, date: daysBefore(1) });
    expect(await pagesOf(d)).toMatchObject([
      { url: 'https://example.com/broken', visits: 6, problem: { kind: 'status', status: 500 } },
    ]);
  });

  it('checks only the 50 most visited unknown pages for a scan', async () => {
    const d = seedSite();
    for (let i = 0; i < 60; i++) {
      seedPage(d, `/p${i}`, 100 - i);
      if (i < 50) seedReport(`https://example.com/p${i}`);
    }
    vi.mocked(scannedPageKeys).mockClear();
    expect(await pagesOf(d)).toEqual([]);
    expect(vi.mocked(scannedPageKeys)).toHaveBeenCalledTimes(1);
    const urls = vi.mocked(scannedPageKeys).mock.calls[0][2];
    expect(urls).toHaveLength(50);
    expect(urls.at(-1)).toBe('https://example.com/p49');
  });

  describe('the host of the URLs', () => {
    const analyzed = (domainId: string, url: string, run: Row = {}, page: Row = {}) => {
      const { id } = fakeDb.seed(siteAnalyses, { domainId, userId: USER, ...run });
      fakeDb.seed(siteAnalysisPages, { siteAnalysisId: id, status: 'complete', url, ...page });
    };
    const urlOf = async (domainId: string) => {
      seedPage(domainId, '/a', 3, { status: 404, outcome: 'not_found' });
      return (await pagesOf(domainId)).map((p) => p.url);
    };
    const BARE = ['https://example.com/a'];
    const WWW = ['https://www.example.com/a'];

    it('is www for a site that was analyzed or scanned on www, always with https', async () => {
      const a = seedSite();
      analyzed(a, 'http://www.example.com/x');
      expect(await urlOf(a)).toEqual(WWW);

      fakeDb.reset();
      const b = seedSite();
      seedReport('https://www.example.com');
      expect(await urlOf(b)).toEqual(WWW);
    });

    it('is the bare host for a site that was never scanned, or scanned on it', async () => {
      expect(await urlOf(seedSite())).toEqual(BARE);
      fakeDb.reset();
      const d = seedSite();
      analyzed(d, 'https://example.com/x');
      // The site analysis comes before a page report.
      seedReport('https://www.example.com/x');
      expect(await urlOf(d)).toEqual(BARE);
    });

    it('ignores another host, another user, another site and a scan that failed', async () => {
      const d = seedSite();
      analyzed(d, 'https://blog.example.com/x');
      analyzed(d, 'https://www.example.com.evil.test/x');
      analyzed(d, 'https://www.example.com/x', { userId: OTHER });
      analyzed(d, 'https://www.example.com/x', { domainId: randomUUID() });
      analyzed(d, 'https://www.example.com/x', {}, { status: 'failed' });
      seedReport('https://www.example.com/x', { userId: OTHER });
      seedReport('https://www.example.com/x', { status: 'failed' });
      seedReport('https://www.example.com:x@evil.test/');
      seedReport('https://www.other.example/x');
      expect(await urlOf(d)).toEqual(BARE);
    });

    it('goes on to the page reports when the analyzed pages are of another host', async () => {
      const d = seedSite();
      analyzed(d, 'https://blog.example.com/x');
      seedReport('https://www.example.com/x');
      expect(await urlOf(d)).toEqual(WWW);
    });
  });

  it('takes www and no www, and a final slash, as one page', async () => {
    const d = seedSite({ domain: { hostname: 'www.example.com' } });
    seedPage(d, '/a', 3);
    seedPage(d, '/a/', 2, { bot: 'ClaudeBot' });
    seedFinding(d, 'https://example.com/a');
    expect(await pagesOf(d)).toEqual([
      {
        url: 'https://www.example.com/a',
        visits: 5,
        bots: ['OAI-SearchBot', 'ClaudeBot'],
        problem: { kind: 'issues', count: 1 },
      },
    ]);
  });
});

describe('setIntentionalBlock', () => {
  const blocks = () => fakeDb.rows(aiBotIntentionalBlocks);

  it('sets a block once, for the actor, and takes it away', async () => {
    const d = seedSite();
    const member = randomUUID();
    await setIntentionalBlock(USER, d, 'Claude-SearchBot', member, true);
    await setIntentionalBlock(USER, d, 'Claude-SearchBot', USER, true);
    await setIntentionalBlock(USER, d, 'GPTBot', USER, true);
    expect(blocks()).toEqual([
      expect.objectContaining({ domainId: d, bot: 'Claude-SearchBot', createdBy: member }),
      expect.objectContaining({ domainId: d, bot: 'GPTBot', createdBy: USER }),
    ]);
    await setIntentionalBlock(USER, d, 'Claude-SearchBot', USER, false);
    await setIntentionalBlock(USER, d, 'Claude-SearchBot', USER, false);
    expect(blocks()).toEqual([expect.objectContaining({ bot: 'GPTBot' })]);
  });

  it('refuses the site of another owner and changes nothing', async () => {
    const d = seedSite({ domain: { userId: OTHER } });
    fakeDb.seed(aiBotIntentionalBlocks, { domainId: d, bot: 'GPTBot' });
    for (const on of [true, false]) {
      await expect(setIntentionalBlock(USER, d, 'GPTBot', USER, on)).rejects.toThrow(
        DomainNotFoundError,
      );
    }
    expect(blocks()).toHaveLength(1);
  });

  it('refuses a bot that is not in the catalog', async () => {
    const d = seedSite();
    await expect(setIntentionalBlock(USER, d, 'gptbot', USER, true)).rejects.toThrow(
      UnknownBotError,
    );
    expect(blocks()).toEqual([]);
  });
});
