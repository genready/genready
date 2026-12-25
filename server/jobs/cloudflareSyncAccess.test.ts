import { describe, it, expect, vi, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';

/**
 * The Cloudflare sync, part 2 (part 1 is cloudflareSync.test.ts): which error means a lost
 * access, users without the feature, the clock and the order of a run, the load after a reconnect
 * and how many sites load at once.
 * The same fakes: an in-memory database, a mocked Cloudflare client and no network.
 */
const h = vi.hoisted(() => ({
  readZoneLimits: vi.fn(),
  queryBotRows: vi.fn(),
  hostHasTraffic: vi.fn(),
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
  ...h,
  cloudflareState: () => 'enabled',
}));
vi.mock('../services/aiBots/ipLists', () => ({ getIpLists: async () => ({ has: () => true }) }));
vi.mock('../services/findings/reportArtifacts', () => ({
  fetchRobots: async () => ({ kind: 'missing' }),
}));

import { fakeDb } from '../tests/helpers/fakeDrizzle';
import {
  NOW,
  cf,
  cfZone,
  connection,
  db,
  linkOf,
  refreshes,
  seedConnection,
  seedDomain,
  seedLink,
  seedZone,
  useFakeCloudflare,
  user,
  valid,
} from '../tests/helpers/fakeCloudflare';
import { cloudflareDomainLinks as links } from '@shared/schemas/aiBots';
import { users } from '@shared/schemas/auth';
import {
  CloudflareApiError,
  CloudflareTokenEndpointError,
} from '../services/aiBots/cloudflareClient';
import {
  SYNC_PAUSES,
  cloudflareAfterDomainVerified,
  loadNewCloudflareHistory,
  resetCloudflareSyncState,
  runCloudflareSync,
} from './cloudflareSync';

const now = new Date('2026-12-23T02:05:00Z');

useFakeCloudflare();

beforeEach(() => {
  resetCloudflareSyncState();
  SYNC_PAUSES.betweenLinksMs = 0;
  SYNC_PAUSES.betweenRequestsMs = 0;
  h.readZoneLimits.mockReset().mockResolvedValue({ notOlderThanS: 2_678_400, maxPageSize: 10_000 });
  h.queryBotRows.mockReset().mockResolvedValue([]);
  h.hostHasTraffic.mockReset().mockResolvedValue(true);
  fakeDb.seed(users, { id: user, plan: 'pro', role: 'user' });
});

/** A site with its own connection and zone. `lastSyncedDay` null means no history yet. */
function seedSite(name: string, lastSyncedDay: string | null, connectionId = seedConnection()) {
  const zoneRowId = seedZone(connectionId, name);
  const domainId = seedDomain(name);
  const historyLoadedAt = lastSyncedDay ? new Date('2026-12-01T02:00:00Z') : null;
  seedLink(domainId, zoneRowId, { historyLoadedAt, lastSyncedDay, hasTraffic: null });
  return { connectionId, zoneRowId, domainId };
}
const sync = async (domainId: string) => {
  await runCloudflareSync(now);
  return linkOf(domainId)?.lastError;
};

describe('the label of an error', () => {
  it.each([[401], [403]])('a %i that stays after a fresh token is access_lost', async (status) => {
    const { domainId } = seedSite('a.example', '2026-12-21');
    h.queryBotRows.mockRejectedValue(new CloudflareApiError(status, 'no'));
    expect(await sync(domainId)).toBe('access_lost');
    expect(h.queryBotRows).toHaveBeenCalledTimes(2);
    expect(refreshes).toHaveLength(2);
  });

  it('a revoked grant is access_lost', async () => {
    const { domainId } = seedSite('a.example', '2026-12-21');
    h.readZoneLimits.mockImplementation(async () => {
      valid.clear();
      throw new CloudflareApiError(403, 'no');
    });
    expect(await sync(domainId)).toBe('access_lost');
  });

  it.each([[400], [401], [403], [500], [0]])(
    'a %i of the token endpoint is cloudflare_error: the access of the user is not lost',
    async (status) => {
      const { domainId } = seedSite('a.example', '2026-12-21');
      cf.refreshTokens.mockRejectedValue(new CloudflareTokenEndpointError(status));
      expect(await sync(domainId)).toBe('cloudflare_error');
    },
  );

  it('a token that another flow made invalid does not stop the sync', async () => {
    const { domainId } = seedSite('a.example', '2026-12-20');
    h.queryBotRows.mockRejectedValueOnce(new CloudflareApiError(403, 'no'));
    expect(await sync(domainId)).toBeNull();
    expect(linkOf(domainId)?.lastSyncedDay).toBe('2026-12-22');
  });
});

describe('the traffic check', () => {
  it('gets the time that the zone keeps', async () => {
    seedSite('a.example', '2026-12-21');
    h.readZoneLimits.mockResolvedValue({ notOlderThanS: 259_200, maxPageSize: 10_000 });
    await runCloudflareSync(now);
    expect(h.hostHasTraffic.mock.calls[0][4]).toBe(259_200);
  });
});

describe('a user without the feature', () => {
  beforeEach(() => {
    fakeDb.rows(users)[0].plan = 'free';
  });

  it('gets no token refresh, no zone list and no new link from the nightly run', async () => {
    const other = randomUUID();
    fakeDb.seed(users, { id: other, plan: 'pro', role: 'user' });
    const lost = seedConnection();
    const paying = seedConnection({ userId: other });
    const site = seedDomain('new.example');
    const payingSite = seedDomain('paying.example', { userId: other });
    cf.listZones.mockResolvedValue([cfZone('new.example'), cfZone('paying.example')]);
    const stored = { ...connection(lost) };

    await runCloudflareSync(now);

    expect(cf.listZones).toHaveBeenCalledTimes(1);
    expect(refreshes).toHaveLength(1);
    expect(connection(lost)).toEqual(stored);
    expect(linkOf(site)).toBeUndefined();
    expect(connection(paying)?.lastError).toBeNull();
    expect(linkOf(payingSite)).toBeDefined();
  });

  it('gets none after a verified site either', async () => {
    seedConnection();
    const site = seedDomain('new.example');
    cf.listZones.mockResolvedValue([cfZone('new.example')]);
    cloudflareAfterDomainVerified(user);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(cf.refreshTokens).not.toHaveBeenCalled();
    expect(cf.listZones).not.toHaveBeenCalled();
    expect(linkOf(site)).toBeUndefined();
  });
});

describe('the order of the nightly run', () => {
  it('syncs the sites with history before the first loads', async () => {
    seedSite('new-1.example', null);
    seedSite('known-1.example', '2026-12-21');
    seedSite('new-2.example', null);
    seedSite('known-2.example', '2026-12-21');
    await runCloudflareSync(now);
    expect(h.readZoneLimits.mock.calls.map(([, zoneId]) => zoneId)).toEqual([
      'cf-known-1.example',
      'cf-known-2.example',
      'cf-new-1.example',
      'cf-new-2.example',
    ]);
  });
});

describe('many users at once', () => {
  /** `count` users, each with sites that miss one day: s0-0.example, s0-1.example and so on. */
  const seedUsers = (count: number, sitesEach = 1) =>
    Array.from({ length: count }, (_, i) => {
      const userId = randomUUID();
      fakeDb.seed(users, { id: userId, plan: 'pro1', role: 'user' });
      const connectionId = seedConnection({ userId });
      for (let n = 0; n < sitesEach; n++) {
        const name = `s${i}-${n}.example`;
        const zoneRowId = seedZone(connectionId, name, { userId });
        const historyLoadedAt = new Date('2026-12-01T02:00:00Z');
        const domainId = seedDomain(name, { userId });
        seedLink(domainId, zoneRowId, { historyLoadedAt, lastSyncedDay: '2026-12-21' });
      }
      return userId;
    });
  const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

  /** Each load waits in its first request until `release`. */
  function holdLoads() {
    const started: string[] = [];
    const waiting: (() => void)[] = [];
    h.readZoneLimits.mockImplementation(async (_token: string, zoneId: string) => {
      started.push(zoneId);
      await new Promise<void>((resolve) => waiting.push(resolve));
      return { notOlderThanS: 2_678_400, maxPageSize: 10_000 };
    });
    return { started, waiting, release: () => waiting.shift()?.() };
  }

  it('loads 3 sites at the same time, the users take turns, and all finish', async () => {
    const all = seedUsers(10, 3);
    const loads = holdLoads();
    const results = all.map((userId) => loadNewCloudflareHistory(userId, now));
    for (let done = 0; done < 30; done++) {
      await vi.waitFor(() => expect(loads.started).toHaveLength(Math.min(done + 3, 30)));
      await tick();
      expect(loads.waiting).toHaveLength(Math.min(3, 30 - done));
      loads.release();
    }
    expect(await Promise.all(results)).toEqual(Array(10).fill(3));
    // Every user has a first site loaded before any user has a third one.
    const firstOfLast = loads.started.indexOf('cf-s9-0.example');
    expect(firstOfLast).toBeLessThan(loads.started.indexOf('cf-s0-2.example'));
    expect(firstOfLast).toBeLessThan(12);
  });

  it('lists the zones of 3 users at the same time after they verify a site', async () => {
    const all = seedUsers(8);
    const waiting: (() => void)[] = [];
    let started = 0;
    cf.listZones.mockImplementation(async () => {
      started++;
      await new Promise<void>((resolve) => waiting.push(resolve));
      return [];
    });
    all.forEach((userId) => cloudflareAfterDomainVerified(userId));
    for (let done = 0; done < 8; done++) {
      await vi.waitFor(() => expect(started).toBe(Math.min(done + 3, 8)));
      await tick();
      expect(waiting).toHaveLength(Math.min(3, 8 - done));
      waiting.shift()?.();
    }
  });

  it('gives the place to the next site when a load fails', async () => {
    const all = seedUsers(5);
    const loads = holdLoads();
    for (let i = 0; i < 3; i++) h.readZoneLimits.mockRejectedValueOnce(new Error('down'));
    const results = all.map((userId) => loadNewCloudflareHistory(userId, now));
    await vi.waitFor(() => expect(loads.waiting).toHaveLength(2));
    loads.release();
    loads.release();
    expect(await Promise.all(results)).toEqual([0, 0, 0, 1, 1]);
  });

  it('a waiting user does not delay the caller, and its later calls share one pass', async () => {
    const all = seedUsers(4);
    const last = all[3];
    const loads = holdLoads();
    all.slice(0, 3).forEach((userId) => void loadNewCloudflareHistory(userId, now));
    await vi.waitFor(() => expect(loads.waiting).toHaveLength(3));

    const result = loadNewCloudflareHistory(last, now);
    expect(cloudflareAfterDomainVerified(last)).toBeUndefined();
    expect(await loadNewCloudflareHistory(last, now)).toBe(0);
    await tick();
    expect(loads.started).toHaveLength(3);

    loads.release();
    await vi.waitFor(() => expect(loads.started).toHaveLength(4));
    while (loads.waiting.length > 0) loads.release();
    expect(await result).toBe(1);
    expect(cf.listZones).toHaveBeenCalledTimes(1);
  });

  it('the nightly run does not wait for a place', async () => {
    const all = seedUsers(4);
    // The nightly run takes the site with history first.
    for (const link of fakeDb.rows(links).slice(0, 3)) link.historyLoadedAt = null;
    const loads = holdLoads();
    all.slice(0, 3).forEach((userId) => void loadNewCloudflareHistory(userId, now));
    await vi.waitFor(() => expect(loads.waiting).toHaveLength(3));
    const night = runCloudflareSync(now);
    await vi.waitFor(() => expect(loads.started).toHaveLength(4));
    while (loads.waiting.length > 0) loads.release();
    expect(await night).toEqual({ synced: 1, failed: 0 });
  });
});

describe('a long run', () => {
  it.each([
    ['the nightly run', () => runCloudflareSync(now)],
    ['a load after a connect', () => loadNewCloudflareHistory(user, now)],
  ])('gives each site the time at its start: %s', async (_name, run) => {
    const a = seedSite('a.example', '2026-12-21');
    const b = seedSite('b.example', '2026-12-21');
    h.queryBotRows.mockImplementationOnce(async () => {
      vi.setSystemTime(NOW.getTime() + 24 * 60 * 60 * 1000);
      return [];
    });
    await run();
    expect(linkOf(a.domainId)?.lastSyncedDay).toBe('2026-12-22');
    expect(linkOf(b.domainId)?.lastSyncedDay).toBe('2026-12-23');
  });
});

describe('a load between 00:00 and 02:00 UTC', () => {
  it('leaves the day that has only just ended to the run at 02:00', async () => {
    const s = seedSite('a.example', null);

    await loadNewCloudflareHistory(user, new Date('2026-12-23T01:59:00Z'));
    expect(linkOf(s.domainId)?.lastSyncedDay).toBe('2026-12-21');

    await runCloudflareSync(new Date('2026-12-23T02:00:00Z'));
    expect(linkOf(s.domainId)?.lastSyncedDay).toBe('2026-12-22');
  });

  it('does not load a link again that has every settled day', async () => {
    seedSite('a.example', '2026-12-21');
    expect(await loadNewCloudflareHistory(user, new Date('2026-12-23T01:59:00Z'))).toBe(0);
    expect(h.readZoneLimits).not.toHaveBeenCalled();
  });
});

describe('after a reconnect', () => {
  const daysOf = (zone: string) =>
    h.queryBotRows.mock.calls
      .map((c) => c[1] as { zoneId: string; from: Date })
      .filter((q) => q.zoneId === `cf-${zone}`)
      .map((q) => q.from.toISOString().slice(0, 10));

  it('loads the missed days of a known link, after the new links', async () => {
    const connectionId = seedConnection();
    const known = seedSite('known.example', '2026-12-19', connectionId);
    const fresh = seedSite('fresh.example', null, connectionId);
    linkOf(known.domainId)!.lastError = 'access_lost';

    expect(await loadNewCloudflareHistory(user, now)).toBe(2);

    expect(daysOf('known.example')).toEqual(['2026-12-20', '2026-12-21', '2026-12-22']);
    expect(daysOf('fresh.example')).toHaveLength(30);
    expect(h.queryBotRows.mock.calls[0][1].zoneId).toBe('cf-fresh.example');
    expect(linkOf(known.domainId)).toMatchObject({ lastSyncedDay: '2026-12-22', lastError: null });
    expect(linkOf(fresh.domainId)?.historyLoadedAt).toEqual(now);
  });

  it('makes no call for links that are up to date', async () => {
    seedSite('a.example', '2026-12-22');
    expect(await loadNewCloudflareHistory(user, now)).toBe(0);
    expect(cf.refreshTokens).not.toHaveBeenCalled();
    expect(h.readZoneLimits).not.toHaveBeenCalled();
  });
});
