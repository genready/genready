import { describe, it, expect, vi, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';

/**
 * The daily Search Console sync. The database is the in-memory fake, so the
 * real queries and upserts run. Google, the token lookup and the property
 * refresh are mocked.
 */

const h = vi.hoisted(() => ({
  queryAnalytics: vi.fn(),
  withAccessToken: vi.fn(),
  refreshProperties: vi.fn(),
  configured: true,
  caps: { dateWithAi: true, pageWithAi: true, pageFilterWithAi: true },
}));

vi.mock('drizzle-orm', async () => ({
  ...(await vi.importActual<object>('drizzle-orm')),
  ...(await import('../tests/helpers/fakeDrizzle')).fakeOperators,
}));
vi.mock('../db', async () => ({
  db: (await import('../tests/helpers/fakeDrizzle')).fakeDb.db,
}));
vi.mock('../services/searchConsole/googleClient', async () => {
  const actual = await vi.importActual<object>('../services/searchConsole/googleClient');
  return {
    ...actual,
    queryAnalytics: h.queryAnalytics,
    GSC_CAPABILITIES: h.caps,
    isSearchConsoleConfigured: () => h.configured,
  };
});
vi.mock('../services/searchConsole/connections', () => ({
  withAccessToken: h.withAccessToken,
  refreshProperties: h.refreshProperties,
}));

import { eq } from 'drizzle-orm';
import { fakeDb } from '../tests/helpers/fakeDrizzle';
import { users } from '@shared/schemas/auth';
import { domains } from '@shared/schemas/domains';
import {
  searchConsoleConnections as connections,
  searchConsoleProperties as properties,
  searchConsoleDomainLinks as links,
  searchConsoleDaily as daily,
} from '@shared/schemas/searchConsole';
import { GoogleApiError, GrantRevokedError } from '../services/searchConsole/googleClient';
import { hostPageFilter } from '../services/searchConsole/matching';
import {
  syncDomainLink,
  runDailySearchConsoleSync,
  tickSearchConsoleSync,
  resetSearchConsoleSyncState,
  loadNewHistory,
  SYNC_PAUSES,
} from './searchConsoleSync';

const NOW = new Date('2026-12-10T12:00:00Z');

beforeEach(() => {
  fakeDb.reset();
  resetSearchConsoleSyncState();
  SYNC_PAUSES.betweenLinksMs = 0;
  SYNC_PAUSES.betweenDaysMs = 0;
  h.configured = true;
  h.caps.dateWithAi = true;
  h.caps.pageFilterWithAi = true;
  h.queryAnalytics.mockReset().mockResolvedValue([]);
  h.withAccessToken.mockReset().mockImplementation(async (_id: string, fn: any) => fn('token'));
  h.refreshProperties.mockReset().mockResolvedValue({ properties: 0, linked: 0, verified: 0 });
});

interface SeedOpts {
  plan?: string;
  role?: string;
  hostname?: string;
  archived?: boolean;
  filtered?: boolean;
  historyLoadedAt?: Date | null;
  lastSyncedAt?: Date | null;
  historyLostAt?: Date | null;
  connectionStatus?: string;
  userId?: string;
}

/** One user with one connection, one property, one domain and its link. */
function seed(opts: SeedOpts = {}) {
  const user = opts.userId
    ? (fakeDb.rows(users).find((u) => u.id === opts.userId) ??
      fakeDb.seed(users, { id: opts.userId, plan: opts.plan ?? 'pro', role: opts.role ?? 'user' }))
    : fakeDb.seed(users, { plan: opts.plan ?? 'pro', role: opts.role ?? 'user' });
  const conn = fakeDb.seed(connections, {
    userId: user.id,
    status: opts.connectionStatus ?? 'active',
  });
  const host = opts.hostname ?? `${randomUUID().slice(0, 8)}.example.com`;
  const prop = fakeDb.seed(properties, {
    connectionId: conn.id,
    userId: user.id,
    siteUrl: `sc-domain:${host}`,
    permissionLevel: 'siteOwner',
  });
  const dom = fakeDb.seed(domains, {
    userId: user.id,
    hostname: host,
    archivedAt: opts.archived ? new Date('2026-12-01T00:00:00Z') : null,
  });
  const link = fakeDb.seed(links, {
    domainId: dom.id,
    propertyId: prop.id,
    filtered: opts.filtered ?? false,
    historyLoadedAt: opts.historyLoadedAt ?? null,
    lastSyncedAt: opts.lastSyncedAt ?? null,
    lastError: null,
    historyLostAt: opts.historyLostAt ?? null,
  });
  return {
    user,
    conn,
    prop,
    dom,
    link,
    linkId: link.id as string,
    domainId: dom.id as string,
    host,
  };
}

const calls = () => h.queryAnalytics.mock.calls.map((c) => ({ site: c[1], ...c[2] }));
const byScope = (scope: string) => calls().filter((c) => c.scope === scope);
const dailyRows = (domainId: string) =>
  fakeDb
    .rows(daily)
    .filter((r) => r.domainId === domainId)
    .sort(
      (a, b) =>
        String(a.date).localeCompare(String(b.date)) ||
        String(a.scope).localeCompare(String(b.scope)),
    );
const linkRow = (id: string) => fakeDb.rows(links).find((l) => l.id === id)!;

describe('syncDomainLink: first run', () => {
  it('asks overall from 16 months ago and generativeAi from 2026-05-18, by date, until today minus 3 days', async () => {
    const s = seed();
    await syncDomainLink(s.linkId, NOW);

    expect(byScope('overall')).toHaveLength(1);
    expect(byScope('overall')[0]).toMatchObject({
      site: `sc-domain:${s.host}`,
      startDate: '2025-08-10',
      endDate: '2026-12-07',
      dimensions: ['date'],
    });
    expect(byScope('generativeAi')).toHaveLength(1);
    expect(byScope('generativeAi')[0]).toMatchObject({
      startDate: '2026-05-18',
      endDate: '2026-12-07',
      dimensions: ['date'],
    });
    expect(h.withAccessToken).toHaveBeenCalledWith(s.conn.id, expect.any(Function));
  });

  it('starts generativeAi at the 16-month start when that is later than 2026-05-18', async () => {
    const s = seed();
    await syncDomainLink(s.linkId, new Date('2028-01-10T12:00:00Z'));
    expect(byScope('overall')[0].startDate).toBe('2026-09-10');
    expect(byScope('generativeAi')[0].startDate).toBe('2026-09-10');
  });

  it('stores one row per day and scope, sets the timestamps and clears lastError', async () => {
    const s = seed();
    fakeDb.rows(links)[0].lastError = 'old';
    h.queryAnalytics.mockImplementation(async (_t: string, _s: string, q: any) =>
      q.scope === 'overall'
        ? [
            { keys: ['2026-12-05'], clicks: 10, impressions: 100 },
            { keys: ['2026-12-06'], clicks: 12, impressions: 120 },
          ]
        : [{ keys: ['2026-12-06'], clicks: 2, impressions: 20 }],
    );
    await syncDomainLink(s.linkId, NOW);

    expect(dailyRows(s.domainId).map((r) => [r.date, r.scope, r.clicks, r.impressions])).toEqual([
      ['2026-12-05', 'overall', 10, 100],
      ['2026-12-06', 'generativeAi', 2, 20],
      ['2026-12-06', 'overall', 12, 120],
    ]);
    expect(dailyRows(s.domainId).every((r) => r.propertyId === s.prop.id)).toBe(true);
    const l = linkRow(s.linkId);
    expect(l.historyLoadedAt).toEqual(NOW);
    expect(l.lastSyncedAt).toEqual(NOW);
    expect(l.lastError).toBeNull();
  });

  it('does not write a day that Google leaves out', async () => {
    const s = seed();
    h.queryAnalytics.mockResolvedValue([{ keys: ['2026-12-05'], clicks: 1, impressions: 2 }]);
    await syncDomainLink(s.linkId, NOW);
    expect(dailyRows(s.domainId).map((r) => r.date)).toEqual(['2026-12-05', '2026-12-05']);
  });

  it('writes a large answer in chunks of at most 500 rows', async () => {
    const s = seed();
    const rows = Array.from({ length: 1200 }, (_, i) => {
      const d = new Date(Date.UTC(2025, 0, 1 + i));
      return { keys: [d.toISOString().slice(0, 10)], clicks: i, impressions: i * 2 };
    });
    h.queryAnalytics.mockImplementation(async (_t: string, _s: string, q: any) =>
      q.scope === 'overall' ? rows : [],
    );
    await syncDomainLink(s.linkId, NOW);
    expect(dailyRows(s.domainId)).toHaveLength(1200);
  });
});

describe('syncDomainLink: later runs', () => {
  it('asks the last 7 days and overwrites stored values', async () => {
    const s = seed({
      historyLoadedAt: new Date('2026-12-01T04:00:00Z'),
      lastSyncedAt: new Date('2026-12-09T04:00:00Z'),
    });
    fakeDb.seed(daily, {
      domainId: s.domainId,
      propertyId: s.prop.id,
      date: '2026-12-06',
      scope: 'overall',
      clicks: 1,
      impressions: 1,
    });
    h.queryAnalytics.mockImplementation(async (_t: string, _s: string, q: any) =>
      q.scope === 'overall' ? [{ keys: ['2026-12-06'], clicks: 50, impressions: 500 }] : [],
    );
    await syncDomainLink(s.linkId, NOW);

    expect(byScope('overall')[0]).toMatchObject({ startDate: '2026-12-01', endDate: '2026-12-07' });
    expect(byScope('generativeAi')[0]).toMatchObject({
      startDate: '2026-12-01',
      endDate: '2026-12-07',
    });
    const rows = dailyRows(s.domainId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ clicks: 50, impressions: 500 });
    expect(linkRow(s.linkId).historyLoadedAt).toEqual(new Date('2026-12-01T04:00:00Z'));
    expect(linkRow(s.linkId).lastSyncedAt).toEqual(NOW);
  });

  it('syncs the gap after an outage longer than a week, from 7 days before lastSyncedAt', async () => {
    const s = seed({
      historyLoadedAt: new Date('2026-09-01T04:00:00Z'),
      lastSyncedAt: new Date('2026-10-20T04:00:00Z'),
    });
    await syncDomainLink(s.linkId, NOW);
    expect(byScope('overall')[0].startDate).toBe('2026-10-13');
    expect(byScope('generativeAi')[0].startDate).toBe('2026-10-13');
  });

  it('never goes earlier than the first-run start', async () => {
    const s = seed({
      historyLoadedAt: new Date('2025-01-01T00:00:00Z'),
      lastSyncedAt: new Date('2025-02-01T00:00:00Z'),
    });
    await syncDomainLink(s.linkId, NOW);
    expect(byScope('overall')[0].startDate).toBe('2025-08-10');
    expect(byScope('generativeAi')[0].startDate).toBe('2026-05-18');
  });
});

describe('syncDomainLink: page filter', () => {
  it('sends the host page filter on every query of a filtered link when Google supports it', async () => {
    h.caps.pageFilterWithAi = true;
    const s = seed({ filtered: true, hostname: 'blog.example.com' });
    await syncDomainLink(s.linkId, NOW);
    for (const c of calls()) expect(c.pageRegex).toBe(hostPageFilter('blog.example.com'));
  });

  it('sends the AI query for the whole property when Google cannot filter it', async () => {
    h.caps.pageFilterWithAi = false;
    const s = seed({ filtered: true, hostname: 'blog.example.com' });
    await syncDomainLink(s.linkId, NOW);
    expect(byScope('overall')[0].pageRegex).toBe(hostPageFilter('blog.example.com'));
    expect(byScope('generativeAi')[0].pageRegex).toBeUndefined();
  });

  it('sends no filter for an unfiltered link', async () => {
    const s = seed({ filtered: false });
    await syncDomainLink(s.linkId, NOW);
    for (const c of calls()) expect(c.pageRegex).toBeUndefined();
  });
});

describe('syncDomainLink: Google without date plus AI', () => {
  it('sends one generativeAi request per day, with no dimensions, from the AI start', async () => {
    h.caps.dateWithAi = false;
    const s = seed();
    h.queryAnalytics.mockImplementation(async (_t: string, _s: string, q: any) => {
      if (q.scope === 'overall') return [];
      return q.startDate === '2026-06-01' ? [{ keys: [], clicks: 4, impressions: 40 }] : [];
    });
    await syncDomainLink(s.linkId, NOW);

    expect(byScope('overall')).toHaveLength(1);
    const ai = byScope('generativeAi');
    // 2026-05-18 .. 2026-12-07 inclusive
    expect(ai).toHaveLength(204);
    expect(ai[0]).toMatchObject({ startDate: '2026-05-18', endDate: '2026-05-18' });
    expect(ai[ai.length - 1]).toMatchObject({ startDate: '2026-12-07', endDate: '2026-12-07' });
    expect(ai.every((c) => c.dimensions === undefined)).toBe(true);
    expect(dailyRows(s.domainId).map((r) => [r.date, r.scope, r.clicks])).toEqual([
      ['2026-06-01', 'generativeAi', 4],
    ]);
  });

  it('a later run sends 7 requests', async () => {
    h.caps.dateWithAi = false;
    const s = seed({
      historyLoadedAt: new Date('2026-12-01T00:00:00Z'),
      lastSyncedAt: new Date('2026-12-09T04:00:00Z'),
    });
    await syncDomainLink(s.linkId, NOW);
    expect(byScope('generativeAi')).toHaveLength(7);
  });
});

describe('syncDomainLink: errors', () => {
  it('writes nothing when the link moved to another property during the fetches', async () => {
    const loadedAt = new Date('2026-12-01T04:00:00Z');
    const syncedAt = new Date('2026-12-09T04:00:00Z');
    const s = seed({ historyLoadedAt: loadedAt, lastSyncedAt: syncedAt });
    const other = fakeDb.seed(properties, {
      connectionId: s.conn.id,
      userId: s.user.id,
      siteUrl: `https://${s.host}/`,
      permissionLevel: 'siteOwner',
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    h.queryAnalytics.mockImplementation(async () => {
      // A property refresh moves the link while Google answers.
      linkRow(s.linkId).propertyId = other.id;
      return [{ keys: ['2026-12-06'], clicks: 3, impressions: 30 }];
    });

    await syncDomainLink(s.linkId, NOW);

    expect(dailyRows(s.domainId)).toEqual([]);
    const l = linkRow(s.linkId);
    expect(l.propertyId).toBe(other.id);
    expect(l.historyLoadedAt).toEqual(loadedAt);
    expect(l.lastSyncedAt).toEqual(syncedAt);
    expect(l.lastError).toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(s.linkId));
    expect(warn).not.toHaveBeenCalledWith(expect.stringContaining(s.host));
    warn.mockRestore();
  });

  it('writes nothing when the property was deleted during the fetches', async () => {
    const loadedAt = new Date('2026-12-01T04:00:00Z');
    const syncedAt = new Date('2026-12-09T04:00:00Z');
    const s = seed({ historyLoadedAt: loadedAt, lastSyncedAt: syncedAt });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    h.queryAnalytics.mockImplementation(async () => {
      // A refresh deletes the property while Google answers (no cascade in this fake).
      await fakeDb.db.delete(properties).where(eq(properties.id, s.prop.id as string));
      return [{ keys: ['2026-12-06'], clicks: 3, impressions: 30 }];
    });

    await syncDomainLink(s.linkId, NOW);

    expect(dailyRows(s.domainId)).toEqual([]);
    const l = linkRow(s.linkId);
    expect(l.historyLoadedAt).toEqual(loadedAt);
    expect(l.lastSyncedAt).toEqual(syncedAt);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(s.linkId));
    warn.mockRestore();
  });

  it('fetches both scopes before it writes: an AI failure stores no overall rows', async () => {
    const s = seed();
    h.queryAnalytics.mockImplementation(async (_t: string, _s: string, q: any) => {
      if (q.scope === 'generativeAi') throw new GoogleApiError(429, 'quota');
      return [{ keys: ['2026-12-05'], clicks: 1, impressions: 2 }];
    });
    await syncDomainLink(s.linkId, NOW);
    expect(dailyRows(s.domainId)).toEqual([]);
    expect(linkRow(s.linkId).lastError).toBe('GoogleApiError 429');
  });

  it('a 429 writes lastError without a token, keeps the old history marker and does not throw', async () => {
    const s = seed();
    h.queryAnalytics.mockRejectedValue(new GoogleApiError(429, 'Quota exceeded for token abc123'));
    await expect(syncDomainLink(s.linkId, NOW)).resolves.toBeUndefined();
    const l = linkRow(s.linkId);
    expect(l.lastError).toBe('GoogleApiError 429');
    expect(l.historyLoadedAt).toBeNull();
    expect(l.lastSyncedAt).toBeNull();
  });

  it('a revoked grant writes lastError', async () => {
    const s = seed();
    h.withAccessToken.mockRejectedValue(new GrantRevokedError());
    await syncDomainLink(s.linkId, NOW);
    expect(linkRow(s.linkId).lastError).toBe('GrantRevokedError');
  });
});

describe('runDailySearchConsoleSync', () => {
  it('syncs every link; a 429 on one link does not stop the next', async () => {
    const a = seed({ hostname: 'a.example.com' });
    const b = seed({ hostname: 'b.example.com' });
    h.queryAnalytics.mockImplementation(async (_t: string, site: string) => {
      if (site === 'sc-domain:a.example.com') throw new GoogleApiError(429, 'Quota');
      return [{ keys: ['2026-12-05'], clicks: 1, impressions: 2 }];
    });
    const out = await runDailySearchConsoleSync(NOW);

    expect(out).toEqual({ synced: 1, failed: 1 });
    expect(linkRow(a.linkId).lastError).toBe('GoogleApiError 429');
    expect(linkRow(b.linkId).lastError).toBeNull();
    expect(dailyRows(b.domainId).length).toBeGreaterThan(0);
    expect(dailyRows(a.domainId)).toHaveLength(0);
  });

  it('skips a free owner without a Google call and leaves historyLostAt to the hourly cleanup', async () => {
    const s = seed({ plan: 'free' });
    const out = await runDailySearchConsoleSync(NOW);
    expect(out).toEqual({ synced: 0, failed: 0 });
    expect(h.queryAnalytics).not.toHaveBeenCalled();
    expect(linkRow(s.linkId).historyLostAt).toBeNull();
  });

  it('keeps an existing historyLostAt of a free owner', async () => {
    const earlier = new Date('2026-11-01T00:00:00Z');
    const s = seed({ plan: 'free', historyLostAt: earlier });
    await runDailySearchConsoleSync(NOW);
    expect(linkRow(s.linkId).historyLostAt).toEqual(earlier);
  });

  it('syncs the gap when the owner has the feature again and leaves historyLostAt to the cleanup', async () => {
    const s = seed({
      plan: 'pro',
      historyLostAt: new Date('2026-11-20T00:00:00Z'),
      historyLoadedAt: new Date('2026-09-01T00:00:00Z'),
      lastSyncedAt: new Date('2026-11-19T04:00:00Z'),
    });
    await runDailySearchConsoleSync(NOW);
    expect(linkRow(s.linkId).historyLostAt).toEqual(new Date('2026-11-20T00:00:00Z'));
    expect(byScope('overall')[0].startDate).toBe('2026-11-12');
  });

  it('syncs the links of an admin (internal plan)', async () => {
    seed({ plan: 'free', role: 'admin' });
    const out = await runDailySearchConsoleSync(NOW);
    expect(out.synced).toBe(1);
  });

  it('skips an archived domain entirely and leaves historyLostAt alone', async () => {
    const paid = seed({ plan: 'pro', archived: true });
    const free = seed({ plan: 'free', archived: true });
    const out = await runDailySearchConsoleSync(NOW);
    expect(out).toEqual({ synced: 0, failed: 0 });
    expect(h.queryAnalytics).not.toHaveBeenCalled();
    expect(linkRow(paid.linkId).lastSyncedAt).toBeNull();
    expect(linkRow(free.linkId).historyLostAt).toBeNull();
  });

  it('skips a link whose connection is revoked', async () => {
    seed({ connectionStatus: 'revoked' });
    const out = await runDailySearchConsoleSync(NOW);
    expect(out).toEqual({ synced: 0, failed: 0 });
    expect(h.queryAnalytics).not.toHaveBeenCalled();
  });

  it('skips a link that already synced today (UTC), so a restart does not repeat the run', async () => {
    seed({
      historyLoadedAt: new Date('2026-12-01T00:00:00Z'),
      lastSyncedAt: new Date('2026-12-10T05:00:00Z'),
    });
    const out = await runDailySearchConsoleSync(NOW);
    expect(out).toEqual({ synced: 0, failed: 0 });
    expect(h.queryAnalytics).not.toHaveBeenCalled();
  });

  it('calls refreshProperties once per user with an active connection and survives its failure', async () => {
    const a = seed({ hostname: 'a.example.com' });
    seed({ hostname: 'a2.example.com', userId: a.user.id as string });
    const b = seed({ hostname: 'b.example.com' });
    h.refreshProperties.mockImplementation(async (userId: string) => {
      if (userId === a.user.id) throw new Error('boom');
      return { properties: 1, linked: 1, verified: 0 };
    });
    const out = await runDailySearchConsoleSync(NOW);
    const ids = h.refreshProperties.mock.calls.map((c) => c[0]).sort();
    expect(ids).toEqual([a.user.id, b.user.id].sort());
    expect(out.synced).toBe(3);
  });

  it('never throws', async () => {
    seed();
    h.refreshProperties.mockRejectedValue(new Error('down'));
    h.queryAnalytics.mockRejectedValue(new Error('down'));
    await expect(runDailySearchConsoleSync(NOW)).resolves.toEqual({ synced: 0, failed: 1 });
  });
});

describe('loadNewHistory (right after a connect)', () => {
  it('loads the 16-month history of each new link of the user, and only of that user', async () => {
    const a = seed({ hostname: 'a.example.com' });
    const a2 = seed({ hostname: 'a2.example.com', userId: a.user.id as string });
    const other = seed({ hostname: 'other.example.com' });
    h.queryAnalytics.mockResolvedValue([{ keys: ['2026-12-05'], clicks: 1, impressions: 2 }]);

    await expect(loadNewHistory(a.user.id as string, NOW)).resolves.toBe(2);

    expect(linkRow(a.linkId).historyLoadedAt).toEqual(NOW);
    expect(linkRow(a2.linkId).historyLoadedAt).toEqual(NOW);
    expect(linkRow(other.linkId).historyLoadedAt).toBeNull();
    expect(byScope('overall')[0].startDate).toBe('2025-08-10');
    expect(h.refreshProperties).not.toHaveBeenCalled();
  });

  it('skips a link that already has its history', async () => {
    const s = seed({
      historyLoadedAt: new Date('2026-12-01T00:00:00Z'),
      lastSyncedAt: new Date('2026-12-09T04:00:00Z'),
    });
    await expect(loadNewHistory(s.user.id as string, NOW)).resolves.toBe(0);
    expect(h.queryAnalytics).not.toHaveBeenCalled();
  });

  it('skips a free owner, an archived domain and a revoked connection', async () => {
    const free = seed({ plan: 'free' });
    const archived = seed({ archived: true });
    const revoked = seed({ connectionStatus: 'revoked' });
    for (const s of [free, archived, revoked]) {
      await expect(loadNewHistory(s.user.id as string, NOW)).resolves.toBe(0);
    }
    expect(h.queryAnalytics).not.toHaveBeenCalled();
  });

  it('does nothing when Search Console is switched off', async () => {
    const s = seed();
    h.configured = false;
    await expect(loadNewHistory(s.user.id as string, NOW)).resolves.toBe(0);
    expect(h.queryAnalytics).not.toHaveBeenCalled();
  });

  it('starts no second load for a user while one is still going', async () => {
    const s = seed();
    let release!: () => void;
    h.queryAnalytics.mockImplementationOnce(
      () => new Promise((resolve) => (release = () => resolve([]))),
    );
    const firstLoad = loadNewHistory(s.user.id as string, NOW);
    await vi.waitFor(() => expect(h.queryAnalytics).toHaveBeenCalledTimes(1));
    await expect(loadNewHistory(s.user.id as string, NOW)).resolves.toBe(0);
    release();
    await expect(firstLoad).resolves.toBe(1);
  });

  it('loads a link added during a running load in one more pass', async () => {
    const s = seed({ hostname: 'a.example.com' });
    let release!: () => void;
    h.queryAnalytics.mockImplementationOnce(
      () => new Promise((resolve) => (release = () => resolve([]))),
    );
    const firstLoad = loadNewHistory(s.user.id as string, NOW);
    await vi.waitFor(() => expect(h.queryAnalytics).toHaveBeenCalledTimes(1));
    const late = seed({ hostname: 'late.example.com', userId: s.user.id as string });
    await expect(loadNewHistory(s.user.id as string, NOW)).resolves.toBe(0);
    release();
    await expect(firstLoad).resolves.toBe(2);
    expect(linkRow(late.linkId).historyLoadedAt).toEqual(NOW);
  });

  it('writes a Google error on the link and never throws', async () => {
    const s = seed();
    h.queryAnalytics.mockRejectedValue(new GoogleApiError(429, 'Quota'));
    await expect(loadNewHistory(s.user.id as string, NOW)).resolves.toBe(0);
    expect(linkRow(s.linkId).lastError).toBe('GoogleApiError 429');
    expect(linkRow(s.linkId).historyLoadedAt).toBeNull();
  });
});

describe('tickSearchConsoleSync', () => {
  const at = (iso: string) => new Date(iso);

  it('does nothing before 04:00 UTC', async () => {
    const run = vi.fn().mockResolvedValue({ synced: 0, failed: 0 });
    expect(await tickSearchConsoleSync(at('2026-12-10T03:59:00Z'), run)).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });

  it('runs at 04:00 UTC and not a second time on the same UTC day', async () => {
    const run = vi.fn().mockResolvedValue({ synced: 0, failed: 0 });
    expect(await tickSearchConsoleSync(at('2026-12-10T04:00:00Z'), run)).toBe(true);
    expect(await tickSearchConsoleSync(at('2026-12-10T04:15:00Z'), run)).toBe(false);
    expect(await tickSearchConsoleSync(at('2026-12-10T22:00:00Z'), run)).toBe(false);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('runs again the next UTC day', async () => {
    const run = vi.fn().mockResolvedValue({ synced: 0, failed: 0 });
    await tickSearchConsoleSync(at('2026-12-10T05:00:00Z'), run);
    expect(await tickSearchConsoleSync(at('2026-12-11T04:00:00Z'), run)).toBe(true);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('does not start a second run while one is still going', async () => {
    let release!: () => void;
    const run = vi.fn().mockImplementation(
      () =>
        new Promise((res) => {
          release = () => res({ synced: 0, failed: 0 });
        }),
    );
    const first = tickSearchConsoleSync(at('2026-12-10T04:00:00Z'), run);
    expect(await tickSearchConsoleSync(at('2026-12-11T04:00:00Z'), run)).toBe(false);
    release();
    await first;
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('does nothing when Search Console is not configured', async () => {
    h.configured = false;
    const run = vi.fn();
    expect(await tickSearchConsoleSync(at('2026-12-10T05:00:00Z'), run)).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });

  it('a failing run does not throw and is not retried the same day', async () => {
    const run = vi.fn().mockRejectedValue(new Error('x'));
    await expect(tickSearchConsoleSync(at('2026-12-10T05:00:00Z'), run)).resolves.toBe(true);
    expect(await tickSearchConsoleSync(at('2026-12-10T06:00:00Z'), run)).toBe(false);
  });
});
