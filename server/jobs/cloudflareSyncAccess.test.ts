import { describe, it, expect, vi, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';

/**
 * The Cloudflare sync, part 2 (part 1 is cloudflareSync.test.ts): which error means a lost
 * access, users without the feature, the clock of a long run and the load after a reconnect.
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
// No sold plan has the feature yet.
vi.mock('@shared/plans', async () => {
  const actual = await vi.importActual<typeof import('@shared/plans')>('@shared/plans');
  return {
    ...actual,
    hasFeature: (plan: string, key: Parameters<typeof actual.hasFeature>[1]) =>
      key === 'analytics.aiBots' ? plan === 'pro' : actual.hasFeature(plan, key),
  };
});

import { fakeDb } from '../tests/helpers/fakeDrizzle';
import {
  NOW,
  cf,
  cfZone,
  connection,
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
