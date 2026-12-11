import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

/**
 * The Search Console SQL that the in-memory fake cannot prove: upserts with
 * ON CONFLICT, transactions, the 90-day purge and the ON DELETE CASCADE
 * chains. Runs only with WP_DB_TESTS=1 against the e2e test database in
 * ~/.genready-e2e-db. Never prints the URL. Google is mocked: no request
 * leaves the machine. Every row hangs off users made by this run (their
 * emails carry the run ID) and goes in afterAll.
 */
const RUN = process.env.WP_DB_TESTS === '1';
const TIMEOUT_MS = 60_000;
const run = randomBytes(4).toString('hex');
const email = (n: string) => `sc-db-${run}-${n}@example.com`;
const host = (n: string) => `sc-db-${run}-${n}.example.com`;

const g = vi.hoisted(() => ({
  listSites: vi.fn(),
  queryAnalytics: vi.fn(),
  getAccessToken: vi.fn(async (_refresh: string) => 'access-token'),
  revokeToken: vi.fn(async () => undefined),
}));

vi.mock('../services/searchConsole/googleClient', async () => {
  const actual = await vi.importActual<typeof import('../services/searchConsole/googleClient')>(
    '../services/searchConsole/googleClient',
  );
  return {
    ...actual,
    listSites: g.listSites,
    queryAnalytics: g.queryAnalytics,
    getAccessToken: g.getAccessToken,
    revokeToken: g.revokeToken,
  };
});
vi.mock('../services/analyticsService', () => ({ trackEvent: vi.fn(async () => undefined) }));

describe.skipIf(!RUN)('Search Console on a real database', { timeout: TIMEOUT_MS }, () => {
  let m: {
    db: (typeof import('../db'))['db'];
    pool: (typeof import('../db'))['pool'];
    sql: (typeof import('drizzle-orm'))['sql'];
    connections: typeof import('../services/searchConsole/connections');
    sync: typeof import('../jobs/searchConsoleSync');
    cleanup: typeof import('../cleanup');
  };
  const savedKey = process.env.SEARCH_CONSOLE_TOKEN_KEY;

  beforeAll(async () => {
    const testUrl = readFileSync(join(homedir(), '.genready-e2e-db'), 'utf8').trim();
    if (!testUrl || process.env.DATABASE_URL !== testUrl) {
      throw new Error('Refusing to run: DATABASE_URL is not the e2e test database.');
    }
    process.env.SEARCH_CONSOLE_TOKEN_KEY = randomBytes(32).toString('hex');
    const dbModule = await import('../db');
    const sync = await import('../jobs/searchConsoleSync');
    sync.SYNC_PAUSES.betweenLinksMs = 0;
    sync.SYNC_PAUSES.betweenDaysMs = 0;
    m = {
      db: dbModule.db,
      pool: dbModule.pool,
      sql: (await import('drizzle-orm')).sql,
      connections: await import('../services/searchConsole/connections'),
      sync,
      cleanup: await import('../cleanup'),
    };
  }, TIMEOUT_MS);

  afterAll(async () => {
    if (savedKey === undefined) delete process.env.SEARCH_CONSOLE_TOKEN_KEY;
    else process.env.SEARCH_CONSOLE_TOKEN_KEY = savedKey;
    if (!m) return;
    // Connections, properties, links, daily rows and domains cascade with the user.
    await m.db.execute(m.sql`DELETE FROM users WHERE email LIKE ${`sc-db-${run}-%`}`);
    await m.pool.end();
  }, TIMEOUT_MS);

  const rows = async <T>(query: ReturnType<typeof m.sql>): Promise<T[]> =>
    (await m.db.execute(query)).rows as T[];

  const user = async (n: string) => {
    const [row] = await rows<{ id: string }>(
      m.sql`INSERT INTO users (email, name) VALUES (${email(n)}, ${n}) RETURNING id`,
    );
    return row.id;
  };
  const domain = async (userId: string, hostname: string, archived = false) => {
    const [row] = await rows<{ id: string }>(m.sql`
      INSERT INTO domains (user_id, hostname, verification_token, archived_at)
      VALUES (${userId}, ${hostname}, ${randomBytes(8).toString('hex')},
              ${archived ? new Date() : null})
      RETURNING id`);
    return row.id;
  };
  const count = async (query: ReturnType<typeof m.sql>) =>
    Number((await rows<{ n: string }>(query))[0].n);
  const dailyCount = (domainId: string) =>
    count(m.sql`SELECT count(*) AS n FROM search_console_daily WHERE domain_id = ${domainId}`);
  const linkOf = async (domainId: string) =>
    (
      await rows<{ id: string; property_id: string }>(
        m.sql`SELECT id, property_id FROM search_console_domain_links WHERE domain_id = ${domainId}`,
      )
    )[0];
  const propertiesOf = (connectionId: string) =>
    rows<{ id: string; site_url: string }>(
      m.sql`SELECT id, site_url FROM search_console_properties
            WHERE connection_id = ${connectionId} ORDER BY site_url`,
    );
  /** Google answers the date dimension: one row per day for both scopes. */
  const googleDays = (days: string[], clicks = 3) =>
    g.queryAnalytics.mockImplementation(async () =>
      days.map((d) => ({ keys: [d], clicks, impressions: clicks * 10 })),
    );

  it('saves a connection once per Google account and refreshes its properties', async () => {
    const u = await user('save');
    const live = await domain(u, host('live'));
    const old = await domain(u, host('old'), true);
    const grant = { refreshToken: 'refresh-1', sub: `sub-${run}-save`, email: 'o@example.com' };
    const id = await m.connections.saveConnection(u, grant);
    // The same Google account again updates the row (ON CONFLICT user_id, google_sub).
    expect(await m.connections.saveConnection(u, { ...grant, refreshToken: 'refresh-2' })).toBe(id);
    expect(
      await count(m.sql`SELECT count(*) AS n FROM search_console_connections WHERE user_id = ${u}`),
    ).toBe(1);

    g.listSites.mockResolvedValue([
      { siteUrl: `sc-domain:${host('live')}`, permissionLevel: 'siteOwner' },
      { siteUrl: `https://${host('old')}/`, permissionLevel: 'siteOwner' },
    ]);
    const out = await m.connections.refreshProperties(u);
    expect(out).toEqual({ properties: 2, linked: 1, verified: 1 });
    expect((await propertiesOf(id)).map((p) => p.site_url)).toEqual([
      `https://${host('old')}/`,
      `sc-domain:${host('live')}`,
    ]);
    expect(await linkOf(live)).toBeDefined();
    expect(await linkOf(old)).toBeUndefined();

    // An empty answer keeps the stored properties and records the error.
    g.listSites.mockResolvedValue([]);
    await m.connections.refreshProperties(u);
    expect(await propertiesOf(id)).toHaveLength(2);
    expect(await linkOf(live)).toBeDefined();
    const [conn] = await rows<{ last_error: string | null; status: string }>(
      m.sql`SELECT last_error, status FROM search_console_connections WHERE id = ${id}`,
    );
    expect(conn.last_error).toEqual(expect.any(String));
    expect(conn.status).toBe('active');
  });

  it('upserts daily rows on (domain_id, date, scope) and moves property_id', async () => {
    const u = await user('upsert');
    const d = await domain(u, host('upsert'));
    const c1 = await m.connections.saveConnection(u, {
      refreshToken: 'r',
      sub: `sub-${run}-up1`,
      email: 'a@example.com',
    });
    const c2 = await m.connections.saveConnection(u, {
      refreshToken: 'r',
      sub: `sub-${run}-up2`,
      email: 'b@example.com',
    });
    g.listSites.mockResolvedValue([
      { siteUrl: `sc-domain:${host('upsert')}`, permissionLevel: 'siteOwner' },
    ]);
    await m.connections.refreshProperties(u);
    const link = await linkOf(d);
    const [p1] = await propertiesOf(c1);
    const [p2] = await propertiesOf(c2);
    // Both accounts list the same siteUrl and permission: the lower id wins (ORDER BY + tie-break).
    expect(link.property_id).toBe([p1.id, p2.id].sort()[0]);
    const other = link.property_id === p1.id ? p2.id : p1.id;

    await m.db.execute(m.sql`
      INSERT INTO search_console_daily (domain_id, property_id, date, scope, clicks, impressions)
      VALUES (${d}, ${other}, '2026-12-01', 'overall', 1, 1)`);
    googleDays(['2026-12-01', '2026-12-02'], 7);
    await m.sync.syncDomainLink(link.id, new Date('2026-12-10T05:00:00Z'));

    const stored = await rows<{
      date: string;
      scope: string;
      property_id: string;
      clicks: number;
    }>(
      m.sql`SELECT to_char(date, 'YYYY-MM-DD') AS date, scope, property_id, clicks
            FROM search_console_daily WHERE domain_id = ${d} ORDER BY date, scope`,
    );
    expect(stored).toEqual([
      { date: '2026-12-01', scope: 'generativeAi', property_id: link.property_id, clicks: 7 },
      { date: '2026-12-01', scope: 'overall', property_id: link.property_id, clicks: 7 },
      { date: '2026-12-02', scope: 'generativeAi', property_id: link.property_id, clicks: 7 },
      { date: '2026-12-02', scope: 'overall', property_id: link.property_id, clicks: 7 },
    ]);
  });

  /** Two accounts of one user list the same siteUrl. Returns the link's copy and the spare one. */
  const twoCopies = async (n: string) => {
    const u = await user(n);
    const d = await domain(u, host(n));
    const c1 = await m.connections.saveConnection(u, {
      refreshToken: `r-${n}1`,
      sub: `sub-${run}-${n}1`,
      email: 'a@example.com',
    });
    const c2 = await m.connections.saveConnection(u, {
      refreshToken: `r-${n}2`,
      sub: `sub-${run}-${n}2`,
      email: 'b@example.com',
    });
    g.listSites.mockResolvedValue([
      { siteUrl: `sc-domain:${host(n)}`, permissionLevel: 'siteOwner' },
    ]);
    await m.connections.refreshProperties(u);
    const link = await linkOf(d);
    const [p1] = await propertiesOf(c1);
    const [p2] = await propertiesOf(c2);
    const inUse = link.property_id;
    const spare = inUse === p1.id ? p2.id : p1.id;
    const usedConnection = inUse === p1.id ? c1 : c2;
    const usedRefresh = inUse === p1.id ? `r-${n}1` : `r-${n}2`;
    googleDays(['2026-12-01', '2026-12-02']);
    await m.sync.syncDomainLink(link.id, new Date('2026-12-10T05:00:00Z'));
    expect(await dailyCount(d)).toBe(4);
    return { u, d, inUse, spare, usedConnection, usedRefresh };
  };
  const dailyProperties = async (domainId: string) =>
    (
      await rows<{ property_id: string }>(
        m.sql`SELECT DISTINCT property_id FROM search_console_daily WHERE domain_id = ${domainId}`,
      )
    ).map((r) => r.property_id);
  const linkHistory = async (domainId: string) =>
    (
      await rows<{
        property_id: string;
        history_loaded_at: Date | null;
        last_synced_at: Date | null;
      }>(
        m.sql`SELECT property_id, history_loaded_at, last_synced_at
              FROM search_console_domain_links WHERE domain_id = ${domainId}`,
      )
    )[0];

  it('keeps the rows when the link moves to another copy of the same siteUrl (revoke)', async () => {
    const s = await twoCopies('samesite');
    const before = await linkHistory(s.d);
    expect(before.history_loaded_at).not.toBeNull();

    await m.db.execute(m.sql`
      UPDATE search_console_connections SET status = 'revoked' WHERE id = ${s.usedConnection}`);
    await m.connections.refreshProperties(s.u);

    const after = await linkHistory(s.d);
    expect(after).toEqual({
      property_id: s.spare,
      history_loaded_at: before.history_loaded_at,
      last_synced_at: before.last_synced_at,
    });
    expect(await dailyCount(s.d)).toBe(4);
    expect(await dailyProperties(s.d)).toEqual([s.spare]);

    // daily.property_id cascades on property delete: the moved rows no longer hang off the old copy.
    await m.db.execute(m.sql`DELETE FROM search_console_properties WHERE id = ${s.inUse}`);
    expect(await dailyCount(s.d)).toBe(4);
    expect((await linkHistory(s.d)).property_id).toBe(s.spare);
  });

  it('keeps the rows when the connection in use is disconnected and another copy remains', async () => {
    const s = await twoCopies('samedisc');
    await m.connections.disconnect(s.u, s.usedConnection);
    expect((await linkHistory(s.d)).property_id).toBe(s.spare);
    expect(await dailyCount(s.d)).toBe(4);
    expect(await dailyProperties(s.d)).toEqual([s.spare]);
  });

  it('keeps the rows when the account in use stops listing the shared property', async () => {
    const s = await twoCopies('samedrop');
    const before = await linkHistory(s.d);
    // Google answers per account: the account in use now lists another site only.
    g.getAccessToken.mockImplementation(async (refresh: string) => `access-${refresh}`);
    g.listSites.mockImplementation(async (token: string) =>
      token === `access-${s.usedRefresh}`
        ? [{ siteUrl: `https://${host('samedrop-other')}/`, permissionLevel: 'siteOwner' }]
        : [{ siteUrl: `sc-domain:${host('samedrop')}`, permissionLevel: 'siteOwner' }],
    );
    try {
      await m.connections.refreshProperties(s.u);
    } finally {
      g.getAccessToken.mockImplementation(async () => 'access-token');
      g.listSites.mockReset();
    }

    expect(
      await count(m.sql`SELECT count(*) AS n FROM search_console_properties WHERE id = ${s.inUse}`),
    ).toBe(0);
    expect(await linkHistory(s.d)).toEqual({
      property_id: s.spare,
      history_loaded_at: before.history_loaded_at,
      last_synced_at: before.last_synced_at,
    });
    expect(await dailyCount(s.d)).toBe(4);
    expect(await dailyProperties(s.d)).toEqual([s.spare]);
  });

  it('a sync with a stale context does not undo a move that ran during its fetches', async () => {
    const s = await twoCopies('race');
    const before = await linkHistory(s.d);
    let moved = false;
    g.queryAnalytics.mockImplementation(async () => {
      if (!moved) {
        moved = true;
        // A refresh during the sync: the account in use is revoked, the link moves.
        await m.db.execute(m.sql`
          UPDATE search_console_connections SET status = 'revoked' WHERE id = ${s.usedConnection}`);
        await m.connections.refreshProperties(s.u);
      }
      return [{ keys: ['2026-12-03'], clicks: 9, impressions: 90 }];
    });

    // The next day's sync read the link (old property) before the move.
    await m.sync.syncDomainLink((await linkOf(s.d)).id, new Date('2026-12-11T05:00:00Z'));

    expect(moved).toBe(true);
    expect(await linkHistory(s.d)).toEqual({ ...before, property_id: s.spare });
    // No row went back onto the old copy, and no new day was written.
    expect(await dailyProperties(s.d)).toEqual([s.spare]);
    expect(await dailyCount(s.d)).toBe(4);
    await m.db.execute(m.sql`DELETE FROM search_console_properties WHERE id = ${s.inUse}`);
    expect(await dailyCount(s.d)).toBe(4);
  });

  it('purges the history of a link lost 90 days ago, and only that', async () => {
    const u = await user('purge');
    const lost = await domain(u, host('lost'));
    const kept = await domain(u, host('kept'));
    await m.connections.saveConnection(u, {
      refreshToken: 'r',
      sub: `sub-${run}-purge`,
      email: 'p@example.com',
    });
    g.listSites.mockResolvedValue([
      { siteUrl: `sc-domain:${host('lost')}`, permissionLevel: 'siteOwner' },
      { siteUrl: `sc-domain:${host('kept')}`, permissionLevel: 'siteOwner' },
    ]);
    await m.connections.refreshProperties(u);
    googleDays(['2026-12-01']);
    for (const d of [lost, kept]) {
      await m.sync.syncDomainLink((await linkOf(d)).id, new Date('2026-12-10T05:00:00Z'));
    }
    expect(await dailyCount(lost)).toBe(2);

    // Lost in the year 2000, so no other link of the e2e database is old enough to match.
    await m.db.execute(m.sql`
      UPDATE search_console_domain_links SET history_lost_at = '2000-01-01T00:00:00Z'
      WHERE domain_id = ${lost}`);
    const purged = await m.cleanup.purgeLostSearchConsoleHistory(new Date('2000-04-01T00:00:00Z'));
    expect(purged).toBe(1);
    expect(await dailyCount(lost)).toBe(0);
    expect(await dailyCount(kept)).toBe(2);
    const [l] = await rows<{ history_loaded_at: Date | null }>(
      m.sql`SELECT history_loaded_at FROM search_console_domain_links WHERE domain_id = ${lost}`,
    );
    expect(l.history_loaded_at).toBeNull();
  });

  it('marks and purges lost history over all links: archived domain, revoked connection, partial first load', async () => {
    const plan = async (n: string, plan: string) => {
      const [row] = await rows<{ id: string }>(
        m.sql`INSERT INTO users (email, name, plan) VALUES (${email(n)}, ${n}, ${plan}) RETURNING id`,
      );
      return row.id;
    };
    const linked = async (u: string, n: string, d: string) => {
      const id = await m.connections.saveConnection(u, {
        refreshToken: 'r',
        sub: `sub-${run}-${n}`,
        email: `${n}@example.com`,
      });
      g.listSites.mockResolvedValue([
        { siteUrl: `sc-domain:${host(n)}`, permissionLevel: 'siteOwner' },
      ]);
      await m.connections.refreshProperties(u);
      return { connectionId: id, linkId: (await linkOf(d)).id };
    };
    const lostAtOf = async (domainId: string) =>
      (
        await rows<{ history_lost_at: Date | null }>(
          m.sql`SELECT history_lost_at FROM search_console_domain_links WHERE domain_id = ${domainId}`,
        )
      )[0].history_lost_at;

    const free = await plan('mfree', 'free');
    const dFree = await domain(free, host('mfree'));
    const a = await linked(free, 'mfree', dFree);
    googleDays(['2026-12-01']);
    await m.sync.syncDomainLink(a.linkId, new Date('2026-12-10T05:00:00Z'));
    expect(await dailyCount(dFree)).toBe(2);
    // The first load failed partway: rows are stored, the load never finished.
    await m.db.execute(m.sql`
      UPDATE search_console_domain_links SET history_loaded_at = NULL WHERE id = ${a.linkId}`);
    await m.db.execute(m.sql`UPDATE domains SET archived_at = NOW() WHERE id = ${dFree}`);
    await m.db.execute(m.sql`
      UPDATE search_console_connections SET status = 'revoked' WHERE id = ${a.connectionId}`);

    const pro = await plan('mpro', 'pro');
    const dPro = await domain(pro, host('mpro'));
    const b = await linked(pro, 'mpro', dPro);
    await m.db.execute(m.sql`
      UPDATE search_console_domain_links SET history_lost_at = NOW() WHERE id = ${b.linkId}`);

    // The plan pass reaches the archived domain and the revoked connection, and clears the paid owner.
    await m.cleanup.markLostSearchConsoleHistory(new Date());
    expect(await lostAtOf(dFree)).not.toBeNull();
    expect(await lostAtOf(dPro)).toBeNull();

    // 90 days later the purge deletes the partial first load too.
    await m.db.execute(m.sql`
      UPDATE search_console_domain_links SET history_lost_at = '2000-01-01T00:00:00Z'
      WHERE id = ${a.linkId}`);
    expect(await m.cleanup.purgeLostSearchConsoleHistory(new Date('2000-04-01T00:00:00Z'))).toBe(1);
    expect(await dailyCount(dFree)).toBe(0);
    const [l] = await rows<{ history_loaded_at: Date | null; last_synced_at: Date | null }>(
      m.sql`SELECT history_loaded_at, last_synced_at FROM search_console_domain_links
            WHERE id = ${a.linkId}`,
    );
    expect(l).toEqual({ history_loaded_at: null, last_synced_at: null });
    // A second run finds nothing to purge.
    expect(await m.cleanup.purgeLostSearchConsoleHistory(new Date('2000-04-01T00:00:00Z'))).toBe(0);
  });

  it('deletes the daily rows with the link when the domain is archived', async () => {
    const u = await user('archive');
    const d = await domain(u, host('archive'));
    await m.connections.saveConnection(u, {
      refreshToken: 'r',
      sub: `sub-${run}-arch`,
      email: 'x@example.com',
    });
    g.listSites.mockResolvedValue([
      { siteUrl: `sc-domain:${host('archive')}`, permissionLevel: 'siteOwner' },
    ]);
    await m.connections.refreshProperties(u);
    googleDays(['2026-12-01']);
    await m.sync.syncDomainLink((await linkOf(d)).id, new Date('2026-12-10T05:00:00Z'));
    expect(await dailyCount(d)).toBe(2);

    await m.db.execute(m.sql`UPDATE domains SET archived_at = NOW() WHERE id = ${d}`);
    await m.connections.refreshProperties(u);
    expect(await linkOf(d)).toBeUndefined();
    expect(await dailyCount(d)).toBe(0);
  });

  it('disconnect and account deletion cascade to properties, links and daily rows', async () => {
    const u = await user('cascade');
    const d = await domain(u, host('cascade'));
    const id = await m.connections.saveConnection(u, {
      refreshToken: 'r',
      sub: `sub-${run}-casc`,
      email: 'c@example.com',
    });
    g.listSites.mockResolvedValue([
      { siteUrl: `sc-domain:${host('cascade')}`, permissionLevel: 'siteOwner' },
    ]);
    await m.connections.refreshProperties(u);
    googleDays(['2026-12-01']);
    await m.sync.syncDomainLink((await linkOf(d)).id, new Date('2026-12-10T05:00:00Z'));
    expect(await dailyCount(d)).toBe(2);

    await m.connections.disconnect(u, id);
    expect(await propertiesOf(id)).toHaveLength(0);
    expect(await linkOf(d)).toBeUndefined();
    expect(await dailyCount(d)).toBe(0);
    const [dom] = await rows<{ verification_status: string }>(
      m.sql`SELECT verification_status FROM domains WHERE id = ${d}`,
    );
    expect(dom.verification_status).toBe('failed');

    // Account deletion: connect again, store history, delete the user.
    const again = await m.connections.saveConnection(u, {
      refreshToken: 'r',
      sub: `sub-${run}-casc`,
      email: 'c@example.com',
    });
    await m.connections.refreshProperties(u);
    await m.sync.syncDomainLink((await linkOf(d)).id, new Date('2026-12-10T05:00:00Z'));
    expect(await dailyCount(d)).toBe(2);
    await m.db.execute(m.sql`DELETE FROM users WHERE id = ${u}`);
    expect(
      await count(m.sql`SELECT count(*) AS n FROM search_console_connections WHERE id = ${again}`),
    ).toBe(0);
    expect(await propertiesOf(again)).toHaveLength(0);
    expect(await dailyCount(d)).toBe(0);
  });
});
