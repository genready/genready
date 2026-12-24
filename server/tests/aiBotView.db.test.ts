import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

/**
 * The queries of the AI bot view that the in-memory fake cannot prove: the sum of the page rows
 * (GROUP BY, array_agg, LIMIT), the day range on date columns, the scanned pages and the upsert
 * of a block. Runs only with WP_DB_TESTS=1 against the e2e test database in ~/.genready-e2e-db,
 * after migrations/0037_ai_bots.sql is applied. Never prints the URL. No request leaves the
 * machine. Every row hangs off a user of this run and goes in afterAll.
 */
const RUN = process.env.WP_DB_TESTS === '1';
const TIMEOUT_MS = 60_000;
const NOW = new Date('2026-12-23T12:00:00Z');
const LAST_DAY = '2026-12-20';
const RANGE = { start: '2026-11-23', end: LAST_DAY };
const run = randomBytes(4).toString('hex');
const email = (n: string) => `ai-view-db-${run}-${n}@example.com`;
/** A hostname of this run. A verified hostname is unique in the whole database. */
const host = (n: string) => `ai-view-db-${run}-${n}.example`;

describe.skipIf(!RUN)('AI bot view on a real database', { timeout: TIMEOUT_MS }, () => {
  let m: {
    db: (typeof import('../db'))['db'];
    pool: (typeof import('../db'))['pool'];
    sql: (typeof import('drizzle-orm'))['sql'];
    view: typeof import('../services/aiBots/view');
    sums: typeof import('../services/aiBots/pageSums');
    pages: typeof import('../services/findings/pageFindings');
  };

  beforeAll(async () => {
    const testUrl = readFileSync(join(homedir(), '.genready-e2e-db'), 'utf8').trim();
    if (!testUrl || process.env.DATABASE_URL !== testUrl) {
      throw new Error('Refusing to run: DATABASE_URL is not the e2e test database.');
    }
    const dbModule = await import('../db');
    m = {
      db: dbModule.db,
      pool: dbModule.pool,
      sql: (await import('drizzle-orm')).sql,
      view: await import('../services/aiBots/view'),
      sums: await import('../services/aiBots/pageSums'),
      pages: await import('../services/findings/pageFindings'),
    };
  }, TIMEOUT_MS);

  afterAll(async () => {
    if (!m) return;
    // Domains, connections, links, day rows, findings, analyses and reports cascade.
    await m.db.execute(m.sql`DELETE FROM users WHERE email LIKE ${`ai-view-db-${run}-%`}`);
    await m.pool.end();
  }, TIMEOUT_MS);

  const all = async (query: ReturnType<typeof m.sql>) =>
    (await m.db.execute(query)).rows as Record<string, unknown>[];
  const insert = async (query: ReturnType<typeof m.sql>) => (await all(query))[0].id as string;

  const user = (n: string) =>
    insert(m.sql`
      INSERT INTO users (email, name, plan) VALUES (${email(n)}, ${n}, 'free') RETURNING id`);
  /** A verified site with an active connection and history until LAST_DAY. */
  const site = async (n: string) => {
    const userId = await user(n);
    const domainId = await insert(m.sql`
      INSERT INTO domains (user_id, hostname, verification_token, verification_status)
      VALUES (${userId}, ${host(n)}, ${randomBytes(32).toString('hex')}, 'verified')
      RETURNING id`);
    const connectionId = await insert(m.sql`
      INSERT INTO cloudflare_connections (user_id, cf_user_id, label, refresh_token_enc)
      VALUES (${userId}, ${`${run}-${n}`}, 'test', 'not-a-token') RETURNING id`);
    const zoneRowId = await insert(m.sql`
      INSERT INTO cloudflare_zones (connection_id, user_id, zone_id, name)
      VALUES (${connectionId}, ${userId}, ${`z-${run}-${n}`}, ${host(n)}) RETURNING id`);
    await m.db.execute(m.sql`
      INSERT INTO cloudflare_domain_links
        (domain_id, zone_row_id, history_loaded_at, last_synced_day, has_traffic)
      VALUES (${domainId}, ${zoneRowId}, NOW(), ${LAST_DAY}, true)`);
    await m.db.execute(m.sql`
      INSERT INTO ai_bot_sites (domain_id, source, robots_blocked_bots, robots_checked_at)
      VALUES (${domainId}, 'cloudflare', ARRAY['Applebot'], NOW())`);
    return { userId, domainId, url: `https://${host(n)}` };
  };

  const dayRow = (
    domainId: string,
    date: string,
    over: { source?: string; bot?: string; read?: number; refused?: number } = {},
  ) => {
    const { source = 'cloudflare', bot = 'OAI-SearchBot', read = 0, refused = 0 } = over;
    return m.db.execute(m.sql`
      INSERT INTO ai_bot_daily
        (domain_id, source, date, bot, read, refused_cloudflare, refused_status, unconfirmed)
      VALUES (${domainId}, ${source}, ${date}, ${bot}, ${read}, ${refused},
              ${refused > 0 ? 403 : null}, 1)`);
  };
  const pageRow = (
    domainId: string,
    path: string,
    visits: number,
    over: {
      source?: string;
      date?: string;
      bot?: string;
      status?: number;
      outcome?: string;
    } = {},
  ) => {
    const { source = 'cloudflare', date = LAST_DAY, bot = 'OAI-SearchBot' } = over;
    return m.db.execute(m.sql`
      INSERT INTO ai_bot_page_daily
        (domain_id, source, date, bot, path_hash, status, path, outcome, visits)
      VALUES (${domainId}, ${source}, ${date}, ${bot}, ${path.slice(0, 64)}, ${over.status ?? 200},
              ${path}, ${over.outcome ?? 'read'}, ${visits})`);
  };
  const report = (userId: string, url: string, status = 'complete', at = NOW) =>
    insert(m.sql`
      INSERT INTO analysis_reports (user_id, url, status, created_at)
      VALUES (${userId}, ${url}, ${status}, ${at}) RETURNING id`);
  const analysisPage = async (
    userId: string,
    domainId: string,
    url: string,
    status = 'complete',
    at = NOW,
  ) => {
    const runId = await insert(m.sql`
      INSERT INTO site_analyses (domain_id, user_id, status, created_at)
      VALUES (${domainId}, ${userId}, 'complete', ${at}) RETURNING id`);
    await m.db.execute(m.sql`
      INSERT INTO site_analysis_pages (site_analysis_id, url, page_type, status)
      VALUES (${runId}, ${url}, 'other', ${status})`);
  };

  const query = (domainId: string) => ({
    domainId,
    source: 'cloudflare',
    range: RANGE,
    bots: ['OAI-SearchBot', 'ChatGPT-User'],
  });
  const notFound = { status: 404, outcome: 'not_found' };
  const serverError = { status: 500, outcome: 'server_error' };
  const refused = { status: 403, outcome: 'refused' };

  it('sums the page rows by path, for one site, source, range and set of bots', async () => {
    const s = await site('sums');
    const other = await site('sums-other');
    await pageRow(s.domainId, '/a', 3);
    await pageRow(s.domainId, '/a', 4, { date: RANGE.start, bot: 'ChatGPT-User' });
    await pageRow(s.domainId, '/a', 5, { ...notFound, date: '2026-12-01' });
    await pageRow(s.domainId, '/b', 1);
    await pageRow(s.domainId, '/b', 500, { ...refused, bot: 'ChatGPT-User' });
    await pageRow(s.domainId, '/refused', 500, refused);
    await pageRow(s.domainId, '/a', 100, { date: '2026-11-22' });
    await pageRow(s.domainId, '/a', 100, { date: '2026-12-21' });
    await pageRow(s.domainId, '/a', 100, { source: 'wordpress' });
    await pageRow(s.domainId, '/a', 100, { bot: 'Googlebot' });
    await pageRow(other.domainId, '/a', 100);

    const rows = await m.sums.sumPageRows(query(s.domainId));
    expect(rows.map((r) => ({ ...r, bots: [...r.bots].sort() }))).toEqual([
      {
        path: '/a',
        visits: 12,
        bots: ['ChatGPT-User', 'OAI-SearchBot'],
        lastReadDay: LAST_DAY,
        lastErrorDay: '2026-12-01',
        errorStatus: 404,
        errorVisits: 5,
      },
      {
        path: '/b',
        visits: 1,
        bots: ['OAI-SearchBot'],
        lastReadDay: LAST_DAY,
        lastErrorDay: null,
        errorStatus: null,
        errorVisits: null,
      },
    ]);
    const top = await m.sums.sumPageRows(query(s.domainId), 1);
    expect(top.map((r) => r.path)).toEqual(['/a']);
  });

  it('gives the error status of the latest day, on a tie the one with more visits', async () => {
    const s = await site('errors');
    await pageRow(s.domainId, '/a', 90, { ...notFound, date: '2026-12-10' });
    await pageRow(s.domainId, '/a', 3, notFound);
    await pageRow(s.domainId, '/a', 2, serverError);
    await pageRow(s.domainId, '/a', 2, { ...serverError, bot: 'ChatGPT-User' });
    expect(await m.sums.sumPageRows(query(s.domainId))).toMatchObject([
      {
        visits: 97,
        lastReadDay: null,
        lastErrorDay: LAST_DAY,
        errorStatus: 500,
        errorVisits: 4,
      },
    ]);
  });

  it('lists a status problem only while no bot read the page on a later day', async () => {
    const s = await site('current');
    const [before, day, after] = ['2026-12-09', '2026-12-10', '2026-12-11'];
    await pageRow(s.domainId, '/fixed', 50, { ...notFound, date: day });
    await pageRow(s.domainId, '/fixed', 1, { bot: 'ChatGPT-User', date: after });
    await report(s.userId, `${s.url}/fixed`);
    await pageRow(s.domainId, '/broken', 30, { date: before });
    await pageRow(s.domainId, '/broken', 1, { ...serverError, date: day });
    await pageRow(s.domainId, '/same-day', 20, { date: day });
    await pageRow(s.domainId, '/same-day', 1, { ...notFound, date: day });
    await pageRow(s.domainId, '/refused', 1, { date: day });
    await pageRow(s.domainId, '/refused', 500, { ...refused, date: day });

    // One day row, so the state is 'ok'.
    await dayRow(s.domainId, day, { read: 1 });
    const { pages } = await m.view.getAiBotView(s.userId, s.domainId, NOW);
    expect(pages.map((p) => [p.url, p.visits, p.problem])).toEqual([
      [`${s.url}/broken`, 31, { kind: 'status', status: 500 }],
      [`${s.url}/same-day`, 21, { kind: 'status', status: 404 }],
      [`${s.url}/refused`, 1, { kind: 'not_scanned' }],
    ]);
  });

  it('builds the view from the rows of the 28 days and the source in use', async () => {
    const s = await site('view');
    await dayRow(s.domainId, '2026-11-22', { read: 1000 });
    await dayRow(s.domainId, RANGE.start, { read: 7 });
    await dayRow(s.domainId, '2026-12-14', { refused: 6 });
    await dayRow(s.domainId, LAST_DAY, { refused: 5 });
    await dayRow(s.domainId, '2026-12-21', { read: 1000 });
    await dayRow(s.domainId, LAST_DAY, { read: 1000, source: 'wordpress' });
    await dayRow(s.domainId, LAST_DAY, { bot: 'Applebot', refused: 50 });
    await pageRow(s.domainId, '/gone', 4, { status: 404, outcome: 'not_found' });
    await pageRow(s.domainId, '/new', 9);

    expect(await m.view.getAiBotView(s.userId, s.domainId, NOW)).toEqual({
      state: 'ok',
      accessLost: false,
      syncError: false,
      historyLoading: false,
      paused: false,
      outdated: true,
      estimated: false,
      range: RANGE,
      warnings: [
        { bot: 'OAI-SearchBot', visits: 11, status: 403, by: 'cloudflare', estimated: false },
      ],
      groups: [
        {
          group: 'search',
          bots: [
            {
              bot: 'OAI-SearchBot',
              read: 7,
              refused: 11,
              refusedBy: 'cloudflare',
              errors: 0,
              block: 'none',
            },
            {
              bot: 'Applebot',
              read: 0,
              refused: 50,
              refusedBy: 'cloudflare',
              errors: 0,
              block: 'robots',
            },
          ],
        },
      ],
      pages: [
        {
          url: `${s.url}/gone`,
          visits: 4,
          bots: ['OAI-SearchBot'],
          problem: { kind: 'status', status: 404 },
        },
        {
          url: `${s.url}/new`,
          visits: 9,
          bots: ['OAI-SearchBot'],
          problem: { kind: 'not_scanned' },
        },
      ],
      unconfirmed: 4,
    });
  });

  it('counts the errors of a bot, confirmed visits only', async () => {
    const s = await site('bot-errors');
    await m.db.execute(m.sql`
      INSERT INTO ai_bot_daily
        (domain_id, source, date, bot, not_found, server_error, unconfirmed)
      VALUES (${s.domainId}, 'cloudflare', ${LAST_DAY}, 'Googlebot', 4, 8, 90)`);
    const { groups } = await m.view.getAiBotView(s.userId, s.domainId, NOW);
    expect(groups).toEqual([
      {
        group: 'engines',
        bots: [
          { bot: 'Googlebot', read: 0, refused: 0, refusedBy: null, errors: 12, block: 'none' },
        ],
      },
    ]);
  });

  it('is linking while a listed zone matches or the site is newly verified', async () => {
    const s = await site('linking');
    const state = async () => (await m.view.getAiBotView(s.userId, s.domainId, NOW)).state;
    const run = (q: ReturnType<typeof m.sql>) => m.db.execute(q);
    const verifiedMinutesAgo = (n: number) =>
      run(m.sql`UPDATE domains SET verified_at = ${new Date(NOW.getTime() - n * 60_000)}
                 WHERE id = ${s.domainId}`);
    await run(m.sql`DELETE FROM cloudflare_domain_links WHERE domain_id = ${s.domainId}`);
    await verifiedMinutesAgo(60);
    expect(await state()).toBe('linking');
    // A connection that changed now does not count: its zones are stored with it.
    await run(m.sql`UPDATE cloudflare_zones SET listed = false WHERE user_id = ${s.userId}`);
    await run(m.sql`UPDATE cloudflare_connections SET updated_at = ${NOW}
                     WHERE user_id = ${s.userId}`);
    expect(await state()).toBe('no_zone');
    await verifiedMinutesAgo(1);
    expect(await state()).toBe('linking');
    await run(m.sql`UPDATE domains SET paused_at = NOW() WHERE id = ${s.domainId}`);
    expect(await m.view.getAiBotView(s.userId, s.domainId, NOW)).toMatchObject({
      state: 'no_zone',
      paused: true,
    });
  });

  it('ends the range of a stopped first load on its newest stored day', async () => {
    const s = await site('stopped');
    await m.db.execute(m.sql`
      UPDATE cloudflare_domain_links
         SET history_loaded_at = NULL, last_synced_day = NULL, last_error = 'access_lost'
       WHERE domain_id = ${s.domainId}`);
    await dayRow(s.domainId, '2026-12-01', { read: 2 });
    await dayRow(s.domainId, '2026-12-08', { read: 3 });
    await dayRow(s.domainId, '2026-12-19', { read: 100, source: 'wordpress' });
    expect(await m.view.getAiBotView(s.userId, s.domainId, NOW)).toMatchObject({
      state: 'ok',
      accessLost: true,
      outdated: true,
      range: { start: '2026-11-11', end: '2026-12-08' },
      groups: [{ bots: [{ read: 5 }] }],
    });
  });

  it('throws not found for the site of another owner', async () => {
    const s = await site('owned');
    const stranger = await user('stranger');
    await expect(m.view.getAiBotView(stranger, s.domainId, NOW)).rejects.toMatchObject({
      name: 'DomainNotFoundError',
    });
    await expect(
      m.view.setIntentionalBlock(stranger, s.domainId, 'GPTBot', stranger, true),
    ).rejects.toMatchObject({ name: 'DomainNotFoundError' });
  });

  it('finds a page with only a page report, and one with only a complete site analysis page', async () => {
    const s = await site('scanned');
    const stranger = await user('scanned-stranger');
    await report(s.userId, `http://www.${host('scanned')}/report/`);
    await report(s.userId, `${s.url}/failed`, 'failed');
    await report(stranger, `${s.url}/foreign`);
    await analysisPage(s.userId, s.domainId, `${s.url}/analyzed`, 'complete');
    await analysisPage(s.userId, s.domainId, `${s.url}/pending`, 'pending');

    const urls = ['report', 'failed', 'foreign', 'analyzed', 'pending', 'never'].map(
      (path) => `${s.url}/${path}`,
    );
    const keys = await m.pages.scannedPageKeys(s.userId, s.domainId, urls);
    expect([...keys].sort()).toEqual([`${host('scanned')}/analyzed`, `${host('scanned')}/report`]);
    expect(await m.pages.scannedPageKeys(s.userId, s.domainId, [])).toEqual(new Set());
  });

  it('takes the host from the newest analyzed page, else from the newest page report', async () => {
    const s = await site('host');
    const stranger = await user('host-stranger');
    const bare = host('host');
    const www = `www.${bare}`;
    const day = (n: number) => new Date(`2026-12-0${n}T00:00:00Z`);
    const read = () => m.pages.scannedHost(s.userId, s.domainId, bare);
    expect(await read()).toBe(bare);

    await report(stranger, `https://${www}/`, 'complete', day(9));
    await report(s.userId, `https://blog.${bare}/`, 'complete', day(9));
    await report(s.userId, `https://${www}/`, 'failed', day(9));
    await report(s.userId, `https://${bare}/`, 'complete', day(1));
    expect(await read()).toBe(bare);
    await report(s.userId, `https://${www}`, 'complete', day(2));
    expect(await read()).toBe(www);

    await analysisPage(s.userId, s.domainId, `https://${bare}/a`, 'complete', day(4));
    await analysisPage(s.userId, s.domainId, `https://${www}/a`, 'complete', day(3));
    expect(await read()).toBe(bare);
    await analysisPage(s.userId, s.domainId, `http://${www}/a`, 'complete', day(5));
    await analysisPage(s.userId, s.domainId, `https://blog.${bare}/a`, 'complete', day(6));
    expect(await read()).toBe(www);

    await dayRow(s.domainId, LAST_DAY, { read: 1 });
    await pageRow(s.domainId, '/b', 1);
    const { pages } = await m.view.getAiBotView(s.userId, s.domainId, NOW);
    expect(pages.map((p) => p.url)).toEqual([`https://${www}/b`]);
  });

  it('takes a "_" in a hostname as it is, not as any character', async () => {
    const s = await site('like');
    const hostname = `a_${host('like')}`;
    // LIKE without an escape finds this newer page of another host first.
    await analysisPage(s.userId, s.domainId, `https://www.${hostname}/a`, 'complete', NOW);
    const other = hostname.replace('_', 'x');
    const later = new Date(NOW.getTime() + 60_000);
    await analysisPage(s.userId, s.domainId, `https://www.${other}/a`, 'complete', later);
    expect(await m.pages.scannedHost(s.userId, s.domainId, hostname)).toBe(`www.${hostname}`);
  });

  it('stores a block once and takes it away', async () => {
    const s = await site('block');
    const blocks = () =>
      all(m.sql`SELECT bot, created_by FROM ai_bot_intentional_blocks
                 WHERE domain_id = ${s.domainId}`);
    const set = (on: boolean) =>
      m.view.setIntentionalBlock(s.userId, s.domainId, 'Claude-SearchBot', s.userId, on);
    await set(true);
    await set(true);
    expect(await blocks()).toEqual([{ bot: 'Claude-SearchBot', created_by: s.userId }]);
    await set(false);
    await set(false);
    expect(await blocks()).toEqual([]);
  });
});
