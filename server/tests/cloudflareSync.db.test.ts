import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import type { DayPage, DayResult, DayTotals } from '../services/aiBots/loadDay';

/**
 * The parts of the Cloudflare sync that the in-memory fake cannot prove: the primary keys, the
 * column limits, the lock on the link row and the queries of the job. Runs only with
 * WP_DB_TESTS=1 against the e2e test database in ~/.genready-e2e-db, after
 * migrations/0037_ai_bots.sql is applied. Never prints the URL. Cloudflare, the IP lists and
 * robots.txt are mocked: no request leaves the machine. Every row hangs off a user of this run
 * and goes in afterAll.
 */
const RUN = process.env.WP_DB_TESTS === '1';
const TIMEOUT_MS = 60_000;
const DAY = '2026-12-20';
const NOW = new Date('2026-12-23T02:05:00Z');
const run = randomBytes(4).toString('hex');
const email = (n: string) => `cf-sync-db-${run}-${n}@example.com`;
/** A hostname of this run. A verified hostname is unique in the whole database. */
const host = (n: string) => `cf-sync-db-${run}-${n}.example`;

const cf = vi.hoisted(() => ({
  refreshTokens: vi.fn(),
  revokeToken: vi.fn(async () => undefined),
  readZoneLimits: vi.fn(async () => ({ notOlderThanS: 2_678_400, maxPageSize: 10_000 })),
  queryBotRows: vi.fn(),
  hostHasTraffic: vi.fn(async () => true),
  cloudflareState: () => 'enabled',
}));
vi.mock('../services/aiBots/cloudflareClient', async () => ({
  ...(await vi.importActual<object>('../services/aiBots/cloudflareClient')),
  ...cf,
}));
vi.mock('../services/aiBots/ipLists', () => ({ getIpLists: async () => ({ has: () => true }) }));
vi.mock('../services/findings/reportArtifacts', () => ({
  fetchRobots: async () => ({ kind: 'ok', body: 'User-agent: ClaudeBot\nDisallow: /\n' }),
}));
// No sold plan has the feature yet.
vi.mock('@shared/plans', async () => ({
  ...(await vi.importActual<object>('@shared/plans')),
  hasFeature: () => true,
}));

const totals = (over: Partial<DayTotals> = {}): DayTotals => ({
  bot: 'GPTBot',
  read: 3,
  refusedCloudflare: 0,
  refusedServer: 0,
  refusedStatus: null,
  notFound: 0,
  serverError: 0,
  unconfirmed: 0,
  ...over,
});
const page = (path: string, over: Partial<DayPage> = {}): DayPage => ({
  bot: 'GPTBot',
  path,
  status: 200,
  outcome: 'read',
  visits: 1,
  ...over,
});

describe.skipIf(!RUN)('Cloudflare sync on a real database', { timeout: TIMEOUT_MS }, () => {
  let m: {
    db: (typeof import('../db'))['db'];
    pool: (typeof import('../db'))['pool'];
    sql: (typeof import('drizzle-orm'))['sql'];
    encryptSecret: (typeof import('../lib/crypto'))['encryptSecret'];
    connections: typeof import('../services/aiBots/connections');
    store: typeof import('../services/aiBots/store');
    job: typeof import('../jobs/cloudflareSync');
  };
  const savedKey = process.env.CLOUDFLARE_TOKEN_KEY;

  beforeAll(async () => {
    const testUrl = readFileSync(join(homedir(), '.genready-e2e-db'), 'utf8').trim();
    if (!testUrl || process.env.DATABASE_URL !== testUrl) {
      throw new Error('Refusing to run: DATABASE_URL is not the e2e test database.');
    }
    process.env.CLOUDFLARE_TOKEN_KEY = randomBytes(32).toString('hex');
    const dbModule = await import('../db');
    m = {
      db: dbModule.db,
      pool: dbModule.pool,
      sql: (await import('drizzle-orm')).sql,
      encryptSecret: (await import('../lib/crypto')).encryptSecret,
      connections: await import('../services/aiBots/connections'),
      store: await import('../services/aiBots/store'),
      job: await import('../jobs/cloudflareSync'),
    };
    m.job.SYNC_PAUSES.betweenLinksMs = 0;
    m.job.SYNC_PAUSES.betweenRequestsMs = 0;
  }, TIMEOUT_MS);

  beforeEach(() => {
    cf.refreshTokens.mockReset().mockResolvedValue({
      accessToken: 'access',
      refreshToken: null,
      expiresInS: 3600,
    });
    cf.queryBotRows.mockReset().mockResolvedValue([row('/')]);
  });

  afterAll(async () => {
    if (savedKey === undefined) delete process.env.CLOUDFLARE_TOKEN_KEY;
    else process.env.CLOUDFLARE_TOKEN_KEY = savedKey;
    if (!m) return;
    // Connections, zones, links, domains and day rows cascade with the user.
    await m.db.execute(m.sql`DELETE FROM users WHERE email LIKE ${`cf-sync-db-${run}-%`}`);
    await m.pool.end();
  }, TIMEOUT_MS);

  const row = (path: string) => ({
    path,
    userAgent: 'GPTBot/1.2',
    clientIp: '192.0.2.1',
    botCategory: '',
    status: 200,
    originStatus: 200,
    contentType: 'html',
    securitySource: 'unknown',
    count: 1,
    sampleInterval: 1,
  });
  const all = async (query: ReturnType<typeof m.sql>) =>
    (await m.db.execute(query)).rows as Record<string, unknown>[];
  const insert = async (query: ReturnType<typeof m.sql>) => (await all(query))[0].id as string;

  /** A user with one connection, zone, verified site and link without history. */
  const site = async (n: string) => {
    const userId = await insert(m.sql`
      INSERT INTO users (email, name, plan) VALUES (${email(n)}, ${n}, 'free') RETURNING id`);
    const domainId = await insert(m.sql`
      INSERT INTO domains (user_id, hostname, verification_token, verification_status)
      VALUES (${userId}, ${host(n)}, ${randomBytes(32).toString('hex')}, 'verified')
      RETURNING id`);
    const token = m.encryptSecret(`refresh-${n}`, 'CLOUDFLARE_TOKEN_KEY');
    const connectionId = await insert(m.sql`
      INSERT INTO cloudflare_connections (user_id, cf_user_id, label, refresh_token_enc)
      VALUES (${userId}, ${`${run}-${n}:x`}, 'test', ${token}) RETURNING id`);
    const zoneRowId = await insert(m.sql`
      INSERT INTO cloudflare_zones (connection_id, user_id, zone_id, name)
      VALUES (${connectionId}, ${userId}, ${`z-${run}-${n}`}, ${host(n)}) RETURNING id`);
    await m.db.execute(m.sql`
      INSERT INTO cloudflare_domain_links (domain_id, zone_row_id)
      VALUES (${domainId}, ${zoneRowId})`);
    await m.db.execute(m.sql`
      INSERT INTO ai_bot_sites (domain_id, source) VALUES (${domainId}, 'cloudflare')`);
    return { userId, domainId, connectionId, zoneRowId };
  };
  const dailyRows = (domainId: string) =>
    all(m.sql`
      SELECT source, date::text AS date, bot, read, refused_status, estimated FROM ai_bot_daily
       WHERE domain_id = ${domainId} ORDER BY source, date, bot`);
  const pageRows = (domainId: string) =>
    all(m.sql`
      SELECT source, date::text AS date, bot, path, path_hash, status, outcome, visits
        FROM ai_bot_page_daily WHERE domain_id = ${domainId} ORDER BY path, path_hash, status`);
  /** A raw query gives a timestamp as text. */
  const asDate = (value: unknown) => (value === null ? null : new Date(value as string));
  const link = async (domainId: string) => {
    const [row] = await all(m.sql`
      SELECT history_loaded_at, last_synced_day::text AS last_synced_day, has_traffic, last_error
        FROM cloudflare_domain_links WHERE domain_id = ${domainId}`);
    return { ...row, history_loaded_at: asDate(row.history_loaded_at) };
  };

  it('replaceDay twice for one day gives the same rows', async () => {
    const s = await site('twice');
    const result: DayResult = {
      totals: [totals(), totals({ bot: 'ClaudeBot', refusedServer: 2, refusedStatus: 403 })],
      pages: [
        ...Array.from({ length: 1100 }, (_, i) => page(`/p${i}`)),
        page('/p0', { status: 404, outcome: 'not_found' }),
      ],
      estimated: true,
    };
    await m.db.execute(m.sql`
      INSERT INTO ai_bot_daily (domain_id, source, date, bot, read)
      VALUES (${s.domainId}, 'wordpress', ${DAY}, 'GPTBot', 9)`);

    expect(await m.store.replaceDay(s.domainId, s.zoneRowId, DAY, result)).toBe(true);
    const first = { daily: await dailyRows(s.domainId), pages: await pageRows(s.domainId) };
    expect(await m.store.replaceDay(s.domainId, s.zoneRowId, DAY, result)).toBe(true);

    expect({ daily: await dailyRows(s.domainId), pages: await pageRows(s.domainId) }).toEqual(
      first,
    );
    expect(first.daily).toHaveLength(3);
    expect(first.pages).toHaveLength(1101);
    expect(await link(s.domainId)).toEqual({
      history_loaded_at: null,
      last_synced_day: null,
      has_traffic: true,
      last_error: null,
    });

    // A day without visits is a valid day. The row of WordPress stays.
    const empty: DayResult = { totals: [], pages: [], estimated: false };
    const progress = { lastSyncedDay: DAY };
    expect(await m.store.replaceDay(s.domainId, s.zoneRowId, DAY, empty, progress)).toBe(true);
    expect((await dailyRows(s.domainId)).map((r) => r.source)).toEqual(['wordpress']);
    expect(await pageRows(s.domainId)).toEqual([]);
    expect(await link(s.domainId)).toMatchObject({ last_synced_day: DAY });
  });

  it('stores broken and long paths', async () => {
    const s = await site('paths');
    const long = `/${'é'.repeat(4998)}`;
    const paths = ['/a\u0000b', '/%ZZ', `${long}1`, `${long}2`];
    const result: DayResult = {
      totals: [totals()],
      pages: paths.map((path) => page(path)),
      estimated: false,
    };
    expect(await m.store.replaceDay(s.domainId, s.zoneRowId, DAY, result)).toBe(true);
    const rows = await pageRows(s.domainId);
    expect(rows.map((r) => r.path).sort()).toEqual(
      ['/ab', '/%ZZ', long.slice(0, 2048), long.slice(0, 2048)].sort(),
    );
    expect(new Set(rows.map((r) => r.path_hash)).size).toBe(4);
  });

  it('writes nothing for a link that uses another zone', async () => {
    const s = await site('other-zone');
    const other = await site('other-zone-2');
    const result: DayResult = { totals: [totals()], pages: [page('/')], estimated: false };
    expect(await m.store.replaceDay(s.domainId, other.zoneRowId, DAY, result)).toBe(false);
    expect(await dailyRows(s.domainId)).toEqual([]);
    expect(await pageRows(s.domainId)).toEqual([]);
  });

  it('a first load stores 30 days, the marks of the link and the robots.txt check', async () => {
    const s = await site('first');
    expect(await m.job.loadNewCloudflareHistory(s.userId, NOW)).toBe(1);
    const days = (await dailyRows(s.domainId)).map((r) => r.date);
    expect(days).toHaveLength(30);
    expect([days[0], days[29]]).toEqual(['2026-11-23', '2026-12-22']);
    const loaded = await link(s.domainId);
    expect(loaded).toMatchObject({
      last_synced_day: '2026-12-22',
      has_traffic: true,
      last_error: null,
    });
    // The job counts on from NOW: a site gets the time at its own start.
    const sinceNow = (value: unknown) => (value as Date).getTime() - NOW.getTime();
    expect(sinceNow(loaded.history_loaded_at)).toBeGreaterThanOrEqual(0);
    expect(sinceNow(loaded.history_loaded_at)).toBeLessThan(TIMEOUT_MS);
    const [checked] = await all(m.sql`
      SELECT robots_blocked_bots, robots_checked_at FROM ai_bot_sites
       WHERE domain_id = ${s.domainId}`);
    expect(checked.robots_blocked_bots).toEqual(['ClaudeBot']);
    expect(asDate(checked.robots_checked_at)).toEqual(loaded.history_loaded_at);
  });

  it('a load after a reconnect also gets the missed days of a known link', async () => {
    const s = await site('missed');
    await m.db.execute(m.sql`
      UPDATE cloudflare_domain_links
         SET history_loaded_at = ${NOW}, last_synced_day = '2026-12-20', last_error = 'access_lost'
       WHERE domain_id = ${s.domainId}`);
    expect(await m.job.loadNewCloudflareHistory(s.userId, NOW)).toBe(1);
    expect((await dailyRows(s.domainId)).map((r) => r.date)).toEqual(['2026-12-21', '2026-12-22']);
    expect(await link(s.domainId)).toMatchObject({
      last_synced_day: '2026-12-22',
      last_error: null,
    });
    expect(await m.job.loadNewCloudflareHistory(s.userId, NOW)).toBe(0);
  });

  it('a disconnect during a first load stops it, and no day row exists after it', async () => {
    const s = await site('disconnect');
    cf.queryBotRows.mockImplementation(async () => {
      if (cf.queryBotRows.mock.calls.length === 3) {
        expect(await dailyRows(s.domainId)).toHaveLength(2);
        await m.connections.disconnectCloudflare(s.userId, s.connectionId);
      }
      return [row('/')];
    });
    expect(await m.job.loadNewCloudflareHistory(s.userId, NOW)).toBe(0);
    expect(cf.queryBotRows).toHaveBeenCalledTimes(3);
    expect(await dailyRows(s.domainId)).toEqual([]);
    expect(await pageRows(s.domainId)).toEqual([]);
    const result: DayResult = { totals: [totals()], pages: [page('/')], estimated: false };
    expect(await m.store.replaceDay(s.domainId, s.zoneRowId, DAY, result)).toBe(false);
  });

  it('a day write that waits for a disconnect writes nothing', async () => {
    const s = await site('lock');
    const result: DayResult = { totals: [totals()], pages: [page('/')], estimated: false };
    let written: Promise<boolean> | undefined;
    let done = false;
    // As the disconnect: lock the link, then delete it.
    await m.db.transaction(async (tx) => {
      await tx.execute(m.sql`
        SELECT 1 FROM cloudflare_domain_links WHERE domain_id = ${s.domainId} FOR UPDATE`);
      written = m.store.replaceDay(s.domainId, s.zoneRowId, DAY, result);
      void written.then(() => (done = true));
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(done).toBe(false);
      await tx.execute(m.sql`
        DELETE FROM cloudflare_domain_links WHERE domain_id = ${s.domainId}`);
    });
    expect(await written).toBe(false);
    expect(await dailyRows(s.domainId)).toEqual([]);
  });

  it('a day write that waits for the delete of its domain holds no lock on the link', async () => {
    const s = await site('delete');
    const result: DayResult = { totals: [totals()], pages: [page('/')], estimated: false };
    let written: Promise<boolean> | undefined;
    await m.db.transaction(async (tx) => {
      await tx.execute(m.sql`SELECT 1 FROM domains WHERE id = ${s.domainId} FOR UPDATE`);
      written = m.store.replaceDay(s.domainId, s.zoneRowId, DAY, result);
      await new Promise((resolve) => setTimeout(resolve, 500));
      // NOWAIT fails when the day write locked the link first: that is the deadlock.
      await tx.execute(m.sql`
        SELECT 1 FROM cloudflare_domain_links WHERE domain_id = ${s.domainId} FOR UPDATE NOWAIT`);
      await tx.execute(m.sql`DELETE FROM domains WHERE id = ${s.domainId}`);
    });
    expect(await written).toBe(false);
    expect(await dailyRows(s.domainId)).toEqual([]);
  });
});
