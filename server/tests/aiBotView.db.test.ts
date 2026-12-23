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
  const report = (userId: string, url: string, status = 'complete') =>
    insert(m.sql`
      INSERT INTO analysis_reports (user_id, url, status) VALUES (${userId}, ${url}, ${status})
      RETURNING id`);
  const analysisPage = async (userId: string, domainId: string, url: string, status: string) => {
    const runId = await insert(m.sql`
      INSERT INTO site_analyses (domain_id, user_id, status)
      VALUES (${domainId}, ${userId}, 'complete') RETURNING id`);
    await m.db.execute(m.sql`
      INSERT INTO site_analysis_pages (site_analysis_id, url, page_type, status)
      VALUES (${runId}, ${url}, 'other', ${status})`);
  };

  it('sums the page rows by path and status, for one site, source, range and set of bots', async () => {
    const s = await site('sums');
    const other = await site('sums-other');
    await pageRow(s.domainId, '/a', 3);
    await pageRow(s.domainId, '/a', 4, { date: RANGE.start, bot: 'ChatGPT-User' });
    await pageRow(s.domainId, '/a', 5, { status: 404, outcome: 'not_found' });
    await pageRow(s.domainId, '/b', 1);
    await pageRow(s.domainId, '/a', 100, { date: '2026-11-22' });
    await pageRow(s.domainId, '/a', 100, { date: '2026-12-21' });
    await pageRow(s.domainId, '/a', 100, { source: 'wordpress' });
    await pageRow(s.domainId, '/a', 100, { bot: 'Googlebot' });
    await pageRow(other.domainId, '/a', 100);

    const query = {
      domainId: s.domainId,
      source: 'cloudflare',
      range: RANGE,
      bots: ['OAI-SearchBot', 'ChatGPT-User'],
    };
    const rows = await m.sums.sumPageRows(query);
    expect(rows.map((r) => ({ ...r, bots: [...r.bots].sort() }))).toEqual([
      {
        path: '/a',
        status: 200,
        outcome: 'read',
        visits: 7,
        bots: ['ChatGPT-User', 'OAI-SearchBot'],
      },
      { path: '/a', status: 404, outcome: 'not_found', visits: 5, bots: ['OAI-SearchBot'] },
      { path: '/b', status: 200, outcome: 'read', visits: 1, bots: ['OAI-SearchBot'] },
    ]);
    expect((await m.sums.sumPageRows(query, 2)).map((r) => r.visits)).toEqual([7, 5]);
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
              block: 'none',
            },
            { bot: 'Applebot', read: 0, refused: 50, refusedBy: 'cloudflare', block: 'robots' },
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
