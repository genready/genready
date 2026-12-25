import { describe, it, expect, vi, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';

/**
 * The nightly Cloudflare sync. The database is the in-memory fake, so the real queries, the
 * real connections module and the real store run. The Cloudflare client, the IP lists and the
 * robots.txt fetch are mocked: no test uses the network.
 */
const h = vi.hoisted(() => ({
  state: 'enabled',
  readZoneLimits: vi.fn(),
  queryBotRows: vi.fn(),
  hostHasTraffic: vi.fn(),
  fetchRobots: vi.fn(),
  /** The robots.txt check reaches its limit. */
  overLimit: false,
}));

vi.mock('drizzle-orm', async () => ({
  ...(await vi.importActual<object>('drizzle-orm')),
  ...(await import('../tests/helpers/fakeDrizzle')).fakeOperators,
}));
vi.mock('../db', async () => ({ db: (await import('../tests/helpers/fakeCloudflare')).db }));
vi.mock(
  '../utils/logger',
  async () => (await import('../tests/helpers/fakeCloudflare')).loggerMock,
);
vi.mock('../services/aiBots/cloudflareClient', async () => ({
  ...(await vi.importActual<object>('../services/aiBots/cloudflareClient')),
  ...(await import('../tests/helpers/fakeCloudflare')).cf,
  readZoneLimits: h.readZoneLimits,
  queryBotRows: h.queryBotRows,
  hostHasTraffic: h.hostHasTraffic,
  cloudflareState: () => h.state,
}));
vi.mock('../services/aiBots/ipLists', () => ({ getIpLists: async () => ({ has: () => true }) }));
vi.mock('../services/findings/reportArtifacts', () => ({ fetchRobots: h.fetchRobots }));
vi.mock('../services/siteChecks/robotsEval', async () => {
  const actual = await vi.importActual<typeof import('../services/siteChecks/robotsEval')>(
    '../services/siteChecks/robotsEval',
  );
  return {
    ...actual,
    blockedBots: (...args: Parameters<typeof actual.blockedBots>) =>
      h.overLimit ? Promise.reject(new actual.RobotsLimitError()) : actual.blockedBots(...args),
  };
});
import { fakeDb } from '../tests/helpers/fakeDrizzle';
import {
  cf,
  cfZone,
  db,
  linkOf,
  loggedText,
  seedConnection,
  seedDomain,
  seedLink,
  seedZone,
  useFakeCloudflare,
  user,
} from '../tests/helpers/fakeCloudflare';
import { users } from '@shared/schemas/auth';
import { domains } from '@shared/schemas/domains';
import {
  aiBotDaily,
  aiBotPageDaily,
  aiBotSites,
  cloudflareDomainLinks,
} from '@shared/schemas/aiBots';
import { AI_BOT_CATALOG } from '@shared/aiBots';
import type { CfRow } from '../services/aiBots/classify';
import { CloudflareApiError } from '../services/aiBots/cloudflareClient';
import { disconnectCloudflare } from '../services/aiBots/connections';
import {
  SYNC_PAUSES,
  cloudflareAfterDomainVerified,
  daysToLoad,
  loadNewCloudflareHistory,
  resetCloudflareSyncState,
  runCloudflareSync,
  tickCloudflareSync,
} from './cloudflareSync';

const now = new Date('2026-12-23T02:05:00Z');
const KEEPS_31_DAYS = 2_678_400;
const KEEPS_3_DAYS = 259_200;
const MAX_PAGE_SIZE = 10_000;

useFakeCloudflare();

beforeEach(() => {
  resetCloudflareSyncState();
  SYNC_PAUSES.betweenLinksMs = 0;
  SYNC_PAUSES.betweenRequestsMs = 0;
  h.state = 'enabled';
  h.overLimit = false;
  h.readZoneLimits
    .mockReset()
    .mockResolvedValue({ notOlderThanS: KEEPS_31_DAYS, maxPageSize: MAX_PAGE_SIZE });
  h.queryBotRows.mockReset().mockResolvedValue([botRow()]);
  h.hostHasTraffic.mockReset().mockResolvedValue(true);
  h.fetchRobots.mockReset().mockResolvedValue({ kind: 'missing' });
  fakeDb.seed(users, { id: user, plan: 'pro', role: 'user' });
});

const botRow = (over: Partial<CfRow> = {}): CfRow => ({
  path: '/',
  userAgent: 'Mozilla/5.0 (compatible; GPTBot/1.2)',
  clientIp: '192.0.2.77',
  botCategory: '',
  status: 200,
  originStatus: 200,
  contentType: 'html',
  securitySource: 'unknown',
  count: 3,
  sampleInterval: 1,
  ...over,
});

interface SeedOpts {
  connection?: Record<string, unknown>;
  domain?: Record<string, unknown>;
  link?: Record<string, unknown>;
}

/** A site with its own connection, zone and link. The default link has no history yet. */
function seedSite(name: string, opts: SeedOpts = {}) {
  const connectionId = seedConnection(opts.connection);
  const zoneRowId = seedZone(connectionId, name);
  const domainId = seedDomain(name, opts.domain);
  seedLink(domainId, zoneRowId, {
    historyLoadedAt: null,
    lastSyncedDay: null,
    hasTraffic: null,
    ...opts.link,
  });
  fakeDb.seed(aiBotSites, {
    domainId,
    source: 'cloudflare',
    robotsBlockedBots: [],
    robotsCheckedAt: null,
  });
  return { connectionId, zoneRowId, domainId };
}
const loadedUntil = (day: string) => ({
  historyLoadedAt: new Date('2026-12-01T02:00:00Z'),
  lastSyncedDay: day,
});

/** The day of each Cloudflare query, in order. */
const queriedDays = (zone?: string) =>
  h.queryBotRows.mock.calls
    .map((c) => c[1])
    .filter((q) => !zone || q.zoneId === `cf-${zone}`)
    .map((q) => q.from.toISOString().slice(0, 10));
const storedDays = (domainId: string, table: object = aiBotDaily) =>
  fakeDb
    .rows(table)
    .filter((r) => r.domainId === domainId && r.source === 'cloudflare')
    .map((r) => r.date as string)
    .sort();
const siteRow = (domainId: string) => fakeDb.rows(aiBotSites).find((r) => r.domainId === domainId)!;
const failOn = (...days: string[]) =>
  h.queryBotRows.mockImplementation(async (_token: string, q: { from: Date }) => {
    if (days.includes(q.from.toISOString().slice(0, 10))) throw new CloudflareApiError(503, 'down');
    return [botRow()];
  });

describe('daysToLoad', () => {
  it('a first load takes 30 full days, newest first, never today', () => {
    const days = daysToLoad({ historyLoadedAt: null, lastSyncedDay: null }, KEEPS_31_DAYS, now);
    expect(days).toHaveLength(30);
    expect(days[0]).toBe('2026-12-22');
    expect(days[29]).toBe('2026-11-23');
  });

  it('later runs take the missing days, oldest first', () => {
    const from = (lastSyncedDay: string) =>
      daysToLoad({ historyLoadedAt: now, lastSyncedDay }, KEEPS_31_DAYS, now);
    expect(from('2026-12-19')).toEqual(['2026-12-20', '2026-12-21', '2026-12-22']);
    expect(from('2026-12-22')).toEqual([]);
  });

  it('a zone that keeps 3 days gives 2 full days, also after a long gap', () => {
    expect(
      daysToLoad({ historyLoadedAt: now, lastSyncedDay: '2026-10-01' }, KEEPS_3_DAYS, now),
    ).toEqual(['2026-12-21', '2026-12-22']);
    expect(daysToLoad({ historyLoadedAt: null, lastSyncedDay: null }, KEEPS_3_DAYS, now)).toEqual([
      '2026-12-22',
      '2026-12-21',
    ]);
  });
});

describe('runCloudflareSync: first load', () => {
  it('stores 30 days, newest first, and marks the history at the end', async () => {
    const s = seedSite('a.example');
    const before: unknown[] = [];
    h.queryBotRows.mockImplementation(async () => {
      before.push(linkOf(s.domainId)?.historyLoadedAt);
      return [botRow()];
    });

    expect(await runCloudflareSync(now)).toEqual({ synced: 1, failed: 0 });

    expect(queriedDays()).toHaveLength(30);
    expect(queriedDays()[0]).toBe('2026-12-22');
    expect(before.every((v) => v === null)).toBe(true);
    expect(new Set(storedDays(s.domainId)).size).toBe(30);
    expect(linkOf(s.domainId)).toMatchObject({
      historyLoadedAt: now,
      lastSyncedDay: '2026-12-22',
      lastError: null,
      hasTraffic: true,
    });
  });

  it('asks for the site and its www host, with the page size of the zone as the limit', async () => {
    seedSite('a.example', { link: loadedUntil('2026-12-21') });
    h.readZoneLimits.mockResolvedValue({ notOlderThanS: KEEPS_31_DAYS, maxPageSize: 2 });
    // One row is less than the limit of 2, so the day is not split.
    await runCloudflareSync(now);
    expect(h.queryBotRows).toHaveBeenCalledTimes(1);
    expect(h.queryBotRows.mock.calls[0][1]).toMatchObject({
      zoneId: 'cf-a.example',
      hosts: ['a.example', 'www.a.example'],
      limit: 2,
    });

    // Two rows fill the limit, so loadDay splits: both got the same number.
    resetCloudflareSyncState();
    seedSite('b.example', { link: loadedUntil('2026-12-21') });
    h.queryBotRows.mockClear();
    h.queryBotRows.mockResolvedValueOnce([botRow(), botRow({ path: '/b' })]);
    await runCloudflareSync(now);
    expect(h.queryBotRows).toHaveBeenCalledTimes(3);
  });

  it('stops at a failed day, stores a label, and starts again on the next run', async () => {
    const s = seedSite('a.example');
    failOn('2026-12-20');

    expect(await runCloudflareSync(now)).toEqual({ synced: 0, failed: 1 });
    expect(queriedDays()).toEqual(['2026-12-22', '2026-12-21', '2026-12-20']);
    expect(linkOf(s.domainId)).toMatchObject({
      historyLoadedAt: null,
      lastSyncedDay: null,
      lastError: 'cloudflare_error',
    });

    failOn();
    h.queryBotRows.mockClear();
    expect(await runCloudflareSync(now)).toEqual({ synced: 1, failed: 0 });
    expect(queriedDays()).toHaveLength(30);
    expect(linkOf(s.domainId)).toMatchObject({ historyLoadedAt: now, lastError: null });
  });

  it('stores an error when the zone keeps no full day', async () => {
    const s = seedSite('a.example');
    h.readZoneLimits.mockResolvedValue({ notOlderThanS: 3600, maxPageSize: MAX_PAGE_SIZE });
    expect(await runCloudflareSync(now)).toEqual({ synced: 0, failed: 1 });
    expect(linkOf(s.domainId)).toMatchObject({
      historyLoadedAt: null,
      lastError: 'history_too_short',
    });
  });

  it('stops when the user disconnects during the load, and no row comes back', async () => {
    const s = seedSite('a.example');
    h.queryBotRows.mockImplementation(async () => {
      if (h.queryBotRows.mock.calls.length === 3) await disconnectCloudflare(user, s.connectionId);
      return [botRow()];
    });

    expect(await runCloudflareSync(now)).toEqual({ synced: 0, failed: 0 });

    expect(h.queryBotRows).toHaveBeenCalledTimes(3);
    expect(linkOf(s.domainId)).toBeUndefined();
    expect(storedDays(s.domainId)).toEqual([]);
    expect(storedDays(s.domainId, aiBotPageDaily)).toEqual([]);
    expect(h.fetchRobots).not.toHaveBeenCalled();
  });

  it('stops when the user disconnects in the pause between two days', async () => {
    const s = seedSite('a.example');
    const site = { ...siteRow(s.domainId) };
    SYNC_PAUSES.betweenRequestsMs = 50;
    const run = runCloudflareSync(now);
    await vi.waitFor(() => expect(storedDays(s.domainId)).toContain('2026-12-22'), { interval: 1 });
    await disconnectCloudflare(user, s.connectionId);

    expect(await run).toEqual({ synced: 0, failed: 0 });

    expect(h.queryBotRows).toHaveBeenCalledTimes(1);
    expect(storedDays(s.domainId)).toEqual([]);
    expect(h.fetchRobots).not.toHaveBeenCalled();
    expect(siteRow(s.domainId)).toEqual(site);
  });

  it('stops when the user disconnects before the traffic check', async () => {
    const s = seedSite('a.example', { link: loadedUntil('2026-12-21') });
    SYNC_PAUSES.betweenRequestsMs = 50;
    h.queryBotRows.mockResolvedValue([]);
    const run = runCloudflareSync(now);
    await vi.waitFor(() => expect(linkOf(s.domainId)?.lastSyncedDay).toBe('2026-12-22'), {
      interval: 1,
    });
    await disconnectCloudflare(user, s.connectionId);

    expect(await run).toEqual({ synced: 0, failed: 0 });
    expect(h.hostHasTraffic).not.toHaveBeenCalled();
    expect(h.fetchRobots).not.toHaveBeenCalled();
  });

  it('locks the domain before the link, the order of an account deletion', async () => {
    seedSite('a.example', { link: loadedUntil('2026-12-21') });
    h.queryBotRows.mockImplementation(async () => {
      fakeDb.locks.length = 0;
      return [botRow()];
    });
    await runCloudflareSync(now);
    expect(fakeDb.locks).toEqual([
      { table: domains, strength: 'key share' },
      { table: cloudflareDomainLinks, strength: 'update' },
    ]);
  });

  it('stops when the link moves to another zone, and leaves the new link alone', async () => {
    const s = seedSite('a.example', { link: loadedUntil('2026-12-19') });
    const other = seedZone(seedConnection(), 'a.example');
    h.queryBotRows.mockImplementation(async () => {
      linkOf(s.domainId)!.zoneRowId = other;
      return [botRow({ path: '/new' })];
    });
    await runCloudflareSync(now);
    expect(h.queryBotRows).toHaveBeenCalledTimes(1);
    expect(linkOf(s.domainId)).toMatchObject({ lastSyncedDay: '2026-12-19', lastError: null });
    // Only the seeded day.
    expect(storedDays(s.domainId)).toEqual(['2026-12-20']);
  });
});

describe('runCloudflareSync: later runs', () => {
  it('loads the days of three failed nights and its own, and keeps the rows from before', async () => {
    const s = seedSite('a.example', { link: loadedUntil('2026-12-18') });
    fakeDb.rows(aiBotDaily).forEach((r) => (r.date = '2026-12-18'));
    h.queryBotRows.mockRejectedValue(new CloudflareApiError(0, 'down'));
    for (const night of ['2026-12-20', '2026-12-21', '2026-12-22']) {
      expect(await runCloudflareSync(new Date(`${night}T02:05:00Z`))).toEqual({
        synced: 0,
        failed: 1,
      });
      expect(storedDays(s.domainId)).toEqual(['2026-12-18']);
      expect(linkOf(s.domainId)).toMatchObject({
        lastSyncedDay: '2026-12-18',
        lastError: 'cloudflare_error',
      });
    }
    h.queryBotRows.mockReset().mockResolvedValue([botRow()]);

    expect(await runCloudflareSync(now)).toEqual({ synced: 1, failed: 0 });

    expect(queriedDays()).toEqual(['2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22']);
    expect(storedDays(s.domainId)).toEqual([
      '2026-12-18',
      '2026-12-19',
      '2026-12-20',
      '2026-12-21',
      '2026-12-22',
    ]);
    expect(linkOf(s.domainId)).toMatchObject({ lastSyncedDay: '2026-12-22', lastError: null });
  });

  it('stops at the first failed day, so the next run goes on from it', async () => {
    const s = seedSite('a.example', { link: loadedUntil('2026-12-19') });
    failOn('2026-12-21');
    await runCloudflareSync(now);
    expect(queriedDays()).toEqual(['2026-12-20', '2026-12-21']);
    expect(linkOf(s.domainId)).toMatchObject({
      lastSyncedDay: '2026-12-20',
      lastError: 'cloudflare_error',
    });

    failOn();
    h.queryBotRows.mockClear();
    await runCloudflareSync(now);
    expect(queriedDays()).toEqual(['2026-12-21', '2026-12-22']);
  });

  it('does not repeat a link that has yesterday', async () => {
    seedSite('a.example', { link: loadedUntil('2026-12-21') });
    expect(await runCloudflareSync(now)).toEqual({ synced: 1, failed: 0 });
    h.queryBotRows.mockClear();
    h.readZoneLimits.mockClear();
    h.fetchRobots.mockClear();

    expect(await runCloudflareSync(now)).toEqual({ synced: 0, failed: 0 });
    expect(h.readZoneLimits).not.toHaveBeenCalled();
    expect(h.queryBotRows).not.toHaveBeenCalled();
    expect(h.fetchRobots).not.toHaveBeenCalled();
  });

  it('replaces a day of Cloudflare and leaves the rows of WordPress', async () => {
    const s = seedSite('a.example', { link: loadedUntil('2026-12-19') });
    h.queryBotRows.mockResolvedValue([]);
    await runCloudflareSync(now);
    expect(storedDays(s.domainId)).toEqual([]);
    expect(storedDays(s.domainId, aiBotPageDaily)).toEqual([]);
    for (const table of [aiBotDaily, aiBotPageDaily]) {
      expect(fakeDb.rows(table).map((r) => r.source)).toEqual(['wordpress']);
    }
    expect(linkOf(s.domainId)).toMatchObject({ lastSyncedDay: '2026-12-22' });
  });

  it('stores the totals and pages of a day, more than one insert chunk', async () => {
    const s = seedSite('a.example', { link: loadedUntil('2026-12-21') });
    h.queryBotRows.mockResolvedValue(
      Array.from({ length: 1200 }, (_, i) => botRow({ path: `/p${i}`, count: 1 })),
    );
    await runCloudflareSync(now);
    expect(storedDays(s.domainId, aiBotPageDaily).filter((d) => d === '2026-12-22')).toHaveLength(
      1200,
    );
    const total = fakeDb.rows(aiBotDaily).find((r) => r.date === '2026-12-22');
    expect(total).toMatchObject({ bot: 'GPTBot', read: 1200, estimated: false });
  });

  it('stores a day with broken paths, cut at 2,048 characters', async () => {
    const s = seedSite('a.example', { link: loadedUntil('2026-12-21') });
    const long = `/${'x'.repeat(4998)}`;
    const paths = ['/a\u0000b', `${long}1`, `${long}2`, '/%ZZ'];
    h.queryBotRows.mockResolvedValue(paths.map((path) => botRow({ path })));
    expect(await runCloudflareSync(now)).toEqual({ synced: 1, failed: 0 });
    const pages = fakeDb
      .rows(aiBotPageDaily)
      .filter((r) => r.domainId === s.domainId && r.date === '2026-12-22');
    expect(pages.map((r) => r.path).sort()).toEqual(
      ['/ab', '/%ZZ', long.slice(0, 2048), long.slice(0, 2048)].sort(),
    );
    expect(new Set(pages.map((r) => r.pathHash)).size).toBe(4);
  });
});

describe('runCloudflareSync: which links', () => {
  it.each([
    ['an owner without the feature', {}, 'free'],
    ['an archived site', { domain: { archivedAt: now } }, 'pro'],
    ['a paused site', { domain: { pausedAt: now } }, 'pro'],
    ['an unverified site', { domain: { verificationStatus: 'pending' } }, 'pro'],
    ['a revoked connection', { connection: { status: 'revoked' } }, 'pro'],
  ] as [string, SeedOpts, string][])('skips %s', async (_name, opts, plan) => {
    fakeDb.rows(users)[0].plan = plan;
    const s = seedSite('a.example', opts);
    expect(await runCloudflareSync(now)).toEqual({ synced: 0, failed: 0 });
    expect(await loadNewCloudflareHistory(user, now)).toBe(0);
    expect(h.readZoneLimits).not.toHaveBeenCalled();
    expect(h.fetchRobots).not.toHaveBeenCalled();
    expect(linkOf(s.domainId)).toMatchObject({ historyLoadedAt: null, lastError: null });
  });

  it('skips a link whose zone is missing and keeps the label', async () => {
    const s = seedSite('a.example', {
      link: { ...loadedUntil('2026-12-20'), lastError: 'zone_missing' },
    });
    // The zone is not on the list, so the refresh does not clear the label.
    cf.listZones.mockResolvedValue([cfZone('other.example')]);
    await runCloudflareSync(now);
    expect(h.readZoneLimits).not.toHaveBeenCalled();
    expect(linkOf(s.domainId)?.lastError).toBe('zone_missing');
  });

  it.each([
    ['a failed day', new CloudflareApiError(503, 'down')],
    ['a good day', null],
  ])('keeps a zone_missing label that appears during %s', async (_name, error) => {
    const s = seedSite('a.example', { link: loadedUntil('2026-12-21') });
    h.queryBotRows.mockImplementation(async () => {
      linkOf(s.domainId)!.lastError = 'zone_missing';
      if (error) throw error;
      return [botRow()];
    });
    await runCloudflareSync(now);
    expect(linkOf(s.domainId)?.lastError).toBe('zone_missing');
  });

  it('writes a label on a failing link and syncs the next one', async () => {
    const a = seedSite('a.example', { link: loadedUntil('2026-12-21') });
    const b = seedSite('b.example', { link: loadedUntil('2026-12-21') });
    h.readZoneLimits.mockImplementation(async (_t: string, zoneId: string) => {
      if (zoneId === 'cf-a.example') throw new CloudflareApiError(200, 'secret detail');
      return { notOlderThanS: KEEPS_31_DAYS, maxPageSize: MAX_PAGE_SIZE };
    });
    expect(await runCloudflareSync(now)).toEqual({ synced: 1, failed: 1 });
    expect(linkOf(a.domainId)?.lastError).toBe('cloudflare_error');
    expect(linkOf(b.domainId)).toMatchObject({ lastError: null, lastSyncedDay: '2026-12-22' });
  });

  it('writes access_lost when Cloudflare refuses the token', async () => {
    const s = seedSite('a.example', { link: loadedUntil('2026-12-21') });
    h.queryBotRows.mockRejectedValue(new CloudflareApiError(403, 'no'));
    await runCloudflareSync(now);
    expect(linkOf(s.domainId)?.lastError).toBe('access_lost');
  });

  it('writes sync_error for a failure on our side, with no text of it in the log', async () => {
    const s = seedSite('a.example', { link: loadedUntil('2026-12-21') });
    h.queryBotRows.mockRejectedValue(new Error('params: /private-path,192.0.2.77'));
    await runCloudflareSync(now);
    expect(linkOf(s.domainId)?.lastError).toBe('sync_error');
    expect(loggedText()).toContain(s.domainId);
    for (const leak of ['private-path', '192.0.2.77', 'a.example']) {
      expect(loggedText()).not.toContain(leak);
    }
  });

  it('lists the zones once for each user with an active connection, and survives a failure', async () => {
    const other = randomUUID();
    fakeDb.seed(users, { id: other, plan: 'pro', role: 'user' });
    seedSite('a.example', { link: loadedUntil('2026-12-21') });
    seedConnection({ userId: other });
    seedConnection({ userId: randomUUID(), status: 'revoked' });
    cf.listZones.mockRejectedValue(new CloudflareApiError(500, 'down'));
    expect(await runCloudflareSync(now)).toEqual({ synced: 1, failed: 0 });
    expect(cf.listZones).toHaveBeenCalledTimes(2);
  });

  it('syncs the links when the list of users cannot be read', async () => {
    const s = seedSite('a.example', { link: loadedUntil('2026-12-21') });
    // The first query of a run is the list of users.
    vi.spyOn(db, 'select').mockImplementationOnce(() => {
      throw new Error('params: secret-user');
    });
    expect(await runCloudflareSync(now)).toEqual({ synced: 1, failed: 0 });
    expect(cf.listZones).not.toHaveBeenCalled();
    expect(linkOf(s.domainId)?.lastSyncedDay).toBe('2026-12-22');
    expect(loggedText()).toContain('listing the Cloudflare users failed');
  });

  it('links a site that the zone refresh finds and loads it in the same run', async () => {
    seedConnection();
    const domainId = seedDomain('new.example');
    cf.listZones.mockResolvedValue([cfZone('new.example')]);
    expect(await runCloudflareSync(now)).toEqual({ synced: 1, failed: 0 });
    expect(linkOf(domainId)?.historyLoadedAt).toEqual(now);
  });
});

describe('robots.txt', () => {
  const sync = async (robots: unknown, stored: Record<string, unknown> = {}) => {
    const s = seedSite('a.example', { link: loadedUntil('2026-12-20') });
    Object.assign(siteRow(s.domainId), stored);
    if (robots instanceof Error) h.fetchRobots.mockRejectedValue(robots);
    else h.fetchRobots.mockResolvedValue(robots);
    const result = await runCloudflareSync(now);
    return { result, site: siteRow(s.domainId), domainId: s.domainId };
  };

  it('stores the bots that the file blocks from the home page, with one read a run', async () => {
    const { site } = await sync({
      kind: 'ok',
      body: 'User-agent: ClaudeBot\nDisallow: /\n\nUser-agent: GPTBot\nDisallow: /private\n',
    });
    expect(site).toMatchObject({ robotsBlockedBots: ['ClaudeBot'], robotsCheckedAt: now });
    expect(h.fetchRobots).toHaveBeenCalledTimes(1);
    expect(h.fetchRobots).toHaveBeenCalledWith('https://a.example');
  });

  it.each([
    ['a missing file', { kind: 'missing' }],
    ['a file that blocks nobody', { kind: 'ok', body: 'User-agent: *\nAllow: /\n' }],
  ])('stores an empty list for %s', async (_name, robots) => {
    const { site } = await sync(robots, { robotsBlockedBots: ['GPTBot'] });
    expect(site).toMatchObject({ robotsBlockedBots: [], robotsCheckedAt: now });
  });

  it.each([['unreadable'], ['oversize']])(
    'sets robots_checked_at to null for a file that is %s',
    async (kind) => {
      const { site, result } = await sync({ kind }, { robotsCheckedAt: new Date('2026-12-22') });
      expect(site.robotsCheckedAt).toBeNull();
      expect(result).toEqual({ synced: 1, failed: 0 });
    },
  );

  it('stores no answer for a file whose rules take too long to check', async () => {
    const body = 'User-agent: *\nDisallow: /';
    h.overLimit = true;
    const { site, result } = await sync(
      { kind: 'ok', body },
      { robotsBlockedBots: ['GPTBot'], robotsCheckedAt: new Date('2026-12-22') },
    );
    expect(site.robotsCheckedAt).toBeNull();
    expect(result).toEqual({ synced: 1, failed: 0 });
  });

  it.each([
    [
      'names of bots in any case and in one group',
      'User-agent: ClaudeBot\nUser-agent: gptbot\nDisallow: /\n\nUser-agent: *\nDisallow: /x\n\nUser-agent: Bytespider\nDisallow: /\nAllow: /$',
      ['GPTBot', 'ClaudeBot'],
    ],
    ['an empty file', '', []],
    ['a block for everyone', 'User-agent: *\nDisallow: /', AI_BOT_CATALOG.map((b) => b.id)],
    [
      'many rules and a block for everyone',
      `User-agent: *\n${'Disallow: /*a*b\n'.repeat(30_000)}Disallow: /`,
      AI_BOT_CATALOG.map((b) => b.id),
    ],
  ])('stores the right bots for %s', async (_name, body, bots) => {
    const { site } = await sync({ kind: 'ok', body });
    expect(site).toMatchObject({ robotsBlockedBots: bots, robotsCheckedAt: now });
  });

  it.each([
    ['the file has no text', { kind: 'ok', body: null }],
    ['the read fails', new Error('boom')],
  ])('leaves no unhandled rejection when %s', async (_name, robots) => {
    const rejections: unknown[] = [];
    const note = (reason: unknown) => rejections.push(reason);
    process.on('unhandledRejection', note);
    const { result } = await sync(robots);
    await new Promise((resolve) => setTimeout(resolve, 20));
    process.off('unhandledRejection', note);
    expect(result).toEqual({ synced: 1, failed: 0 });
    expect(rejections).toEqual([]);
  });

  it('does not fail the sync when the check throws', async () => {
    const { result, domainId } = await sync(new Error('boom'));
    expect(result).toEqual({ synced: 1, failed: 0 });
    expect(linkOf(domainId)?.lastError).toBeNull();
  });
});

describe('has_traffic', () => {
  it('is true after a day with rows, with no extra call', async () => {
    const s = seedSite('a.example', { link: loadedUntil('2026-12-20') });
    h.queryBotRows.mockResolvedValueOnce([botRow()]).mockResolvedValueOnce([]);
    await runCloudflareSync(now);
    expect(linkOf(s.domainId)?.hasTraffic).toBe(true);
    expect(h.hostHasTraffic).not.toHaveBeenCalled();
  });

  it.each([[true], [false]])('is the answer of Cloudflare (%s) without rows', async (answer) => {
    const s = seedSite('a.example', { link: loadedUntil('2026-12-20') });
    h.queryBotRows.mockResolvedValue([]);
    h.hostHasTraffic.mockResolvedValue(answer);
    await runCloudflareSync(now);
    expect(linkOf(s.domainId)?.hasTraffic).toBe(answer);
    expect(h.hostHasTraffic).toHaveBeenCalledTimes(1);
    expect(h.hostHasTraffic.mock.calls[0].slice(1, 3)).toEqual([
      'cf-a.example',
      ['a.example', 'www.a.example'],
    ]);
  });

  it('stays as it is when that call fails, and the sync is still good', async () => {
    const s = seedSite('a.example', { link: { ...loadedUntil('2026-12-21'), hasTraffic: true } });
    h.queryBotRows.mockResolvedValue([]);
    h.hostHasTraffic.mockRejectedValue(new CloudflareApiError(500, 'down'));
    expect(await runCloudflareSync(now)).toEqual({ synced: 1, failed: 0 });
    expect(linkOf(s.domainId)).toMatchObject({ hasTraffic: true, lastError: null });
  });
});

describe('loadNewCloudflareHistory (right after a connect)', () => {
  it('loads new links and the missed days of old ones, and of no other user', async () => {
    const other = randomUUID();
    fakeDb.seed(users, { id: other, plan: 'pro', role: 'user' });
    const fresh = seedSite('a.example');
    const loaded = seedSite('b.example', { link: loadedUntil('2026-12-20') });
    const foreign = seedSite('c.example', { domain: { userId: other } });
    expect(await loadNewCloudflareHistory(user, now)).toBe(2);
    expect(linkOf(fresh.domainId)?.historyLoadedAt).toEqual(now);
    expect(linkOf(loaded.domainId)?.lastSyncedDay).toBe('2026-12-22');
    expect(linkOf(foreign.domainId)?.historyLoadedAt).toBeNull();
  });

  /** The first query waits until `release` is called. */
  function holdFirstQuery(): () => void {
    let release!: () => void;
    const held = new Promise<CfRow[]>((resolve) => (release = () => resolve([])));
    h.queryBotRows.mockImplementationOnce(() => held);
    return () => release();
  }
  const firstQuery = () => vi.waitFor(() => expect(h.queryBotRows).toHaveBeenCalledTimes(1));

  it('does not load a link twice when the nightly run comes at the same time', async () => {
    seedSite('a.example');
    const release = holdFirstQuery();
    const load = loadNewCloudflareHistory(user, now);
    await firstQuery();
    const nightly = runCloudflareSync(now);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(h.queryBotRows).toHaveBeenCalledTimes(1);
    release();
    expect(await load).toBe(1);
    expect(await nightly).toEqual({ synced: 0, failed: 0 });
    expect(h.queryBotRows).toHaveBeenCalledTimes(30);
  });

  it('loads a link that was added during a running load in one more pass', async () => {
    seedSite('a.example');
    const release = holdFirstQuery();
    const load = loadNewCloudflareHistory(user, now);
    await firstQuery();
    const late = seedSite('late.example');
    expect(await loadNewCloudflareHistory(user, now)).toBe(0);
    release();
    expect(await load).toBe(2);
    expect(linkOf(late.domainId)?.historyLoadedAt).toBeInstanceOf(Date);
  });

  it('does not try a failed site again in the extra pass', async () => {
    seedSite('bad.example');
    let fail!: () => void;
    h.queryBotRows.mockImplementation((_token: string, q: { zoneId: string }) =>
      q.zoneId === 'cf-bad.example'
        ? new Promise((_resolve, reject) => {
            fail = () => reject(new CloudflareApiError(503, 'down'));
          })
        : Promise.resolve([botRow()]),
    );
    const load = loadNewCloudflareHistory(user, now);
    await firstQuery();
    const late = seedSite('late.example');
    expect(await loadNewCloudflareHistory(user, now)).toBe(0);
    fail();
    expect(await load).toBe(1);
    expect(queriedDays('bad.example')).toHaveLength(1);
    expect(linkOf(late.domainId)?.historyLoadedAt).toBeInstanceOf(Date);
  });

  it('refreshes the zones in the extra pass when a site is verified during a load', async () => {
    seedSite('a.example');
    const release = holdFirstQuery();
    const load = loadNewCloudflareHistory(user, now);
    await firstQuery();
    const domainId = seedDomain('new.example');
    cf.listZones.mockResolvedValue([cfZone('a.example'), cfZone('new.example')]);
    cloudflareAfterDomainVerified(user);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(cf.listZones).not.toHaveBeenCalled();
    release();
    expect(await load).toBe(2);
    expect(cf.listZones).toHaveBeenCalledTimes(1);
    expect(linkOf(domainId)?.historyLoadedAt).toBeInstanceOf(Date);
  });

  it('never throws', async () => {
    seedSite('a.example');
    h.readZoneLimits.mockRejectedValue(new Error('down'));
    await expect(loadNewCloudflareHistory(user, now)).resolves.toBe(0);
  });
});

describe('cloudflareAfterDomainVerified', () => {
  it('links the site and loads its history in the background', async () => {
    seedConnection();
    const domainId = seedDomain('new.example');
    cf.listZones.mockResolvedValue([cfZone('new.example')]);
    expect(cloudflareAfterDomainVerified(user)).toBeUndefined();
    expect(linkOf(domainId)).toBeUndefined();
    await vi.waitFor(() => expect(linkOf(domainId)?.historyLoadedAt).toBeInstanceOf(Date));
  });

  // What purgeLostAiBots leaves after 90 days without the plan.
  it('loads the first 30 days again for a link that the purge reset', async () => {
    const s = seedSite('a.example', { link: { historyLoadedAt: null, lastSyncedDay: null } });
    cf.listZones.mockResolvedValue([cfZone('a.example')]);
    cloudflareAfterDomainVerified(user);
    await vi.waitFor(() => expect(linkOf(s.domainId)?.historyLoadedAt).toBeInstanceOf(Date));
    expect(queriedDays()).toHaveLength(30);
  });

  it('lists the zones at most twice for 20 calls at once', async () => {
    seedConnection();
    const domainId = seedDomain('new.example');
    cf.listZones.mockResolvedValue([cfZone('new.example')]);
    for (let i = 0; i < 20; i++) cloudflareAfterDomainVerified(user);
    await vi.waitFor(() => expect(linkOf(domainId)?.historyLoadedAt).toBeInstanceOf(Date));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(cf.listZones.mock.calls.length).toBeLessThanOrEqual(2);
    expect(queriedDays()).toHaveLength(30);
  });

  it('loads the known links when the zone refresh fails', async () => {
    const s = seedSite('a.example');
    // The first transaction stores the token, the second one updates the links.
    const real = db.transaction;
    const spy = vi.spyOn(db, 'transaction');
    spy.mockImplementationOnce(real).mockRejectedValueOnce(new Error('down'));
    cloudflareAfterDomainVerified(user);
    await vi.waitFor(() => expect(linkOf(s.domainId)?.historyLoadedAt).toBeInstanceOf(Date));
    expect(loggedText()).toContain('Cloudflare zone refresh failed');
  });

  it('makes no Cloudflare call for a user without an active connection', async () => {
    seedConnection({ status: 'revoked' });
    seedDomain('new.example');
    cloudflareAfterDomainVerified(user);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(cf.listZones).not.toHaveBeenCalled();
  });
});

describe('the switch', () => {
  it.each([['disabled'], ['not_configured']])('makes no call when it is %s', async (state) => {
    const s = seedSite('a.example');
    h.state = state;
    const run = vi.fn();
    expect(await tickCloudflareSync(now, run)).toBe(false);
    expect(run).not.toHaveBeenCalled();
    expect(await runCloudflareSync(now)).toEqual({ synced: 0, failed: 0 });
    expect(await loadNewCloudflareHistory(user, now)).toBe(0);
    cloudflareAfterDomainVerified(user);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(cf.listZones).not.toHaveBeenCalled();
    expect(h.readZoneLimits).not.toHaveBeenCalled();
    expect(linkOf(s.domainId)?.historyLoadedAt).toBeNull();
  });
});

describe('tickCloudflareSync', () => {
  const at = (iso: string) => new Date(iso);

  it('does nothing before 02:00 UTC', async () => {
    const run = vi.fn();
    expect(await tickCloudflareSync(at('2026-12-23T01:59:00Z'), run)).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });

  it('runs once on a UTC day and again on the next', async () => {
    const run = vi.fn().mockResolvedValue({ synced: 0, failed: 0 });
    expect(await tickCloudflareSync(at('2026-12-23T02:00:00Z'), run)).toBe(true);
    expect(await tickCloudflareSync(at('2026-12-23T02:15:00Z'), run)).toBe(false);
    expect(await tickCloudflareSync(at('2026-12-24T02:00:00Z'), run)).toBe(true);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('does not start a second run while one is going', async () => {
    let release!: () => void;
    const run = vi.fn(() => new Promise<void>((resolve) => (release = resolve)));
    const first = tickCloudflareSync(at('2026-12-23T02:00:00Z'), run);
    expect(await tickCloudflareSync(at('2026-12-24T02:00:00Z'), run)).toBe(false);
    release();
    expect(await first).toBe(true);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('survives a run that fails', async () => {
    const run = vi.fn().mockRejectedValue(new Error('x'));
    await expect(tickCloudflareSync(now, run)).resolves.toBe(true);
  });
});
