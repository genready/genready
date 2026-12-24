import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

/**
 * The AI bot tables and their retention (phase 4), which a mock cannot prove:
 * the SQL of the batched deletes, the constraint names and the cascades. Runs
 * only with WP_DB_TESTS=1 against the e2e test database in ~/.genready-e2e-db,
 * after migrations/0037_ai_bots.sql is applied. Never prints the URL. Every
 * row carries the run ID and goes in afterAll.
 *
 * The cleanup functions act on the WHOLE test database, not only on the rows of this run.
 *
 * The users are on the free plan, which lacks the feature `analytics.aiBots`,
 * so they count as having lost it. The paid plans and the internal plan have it.
 */
const RUN = process.env.WP_DB_TESTS === '1';
const TIMEOUT_MS = 60_000;
const DAY_MS = 24 * 60 * 60 * 1000;
const run = randomBytes(4).toString('hex');
const email = (n: string) => `ai-bots-db-${run}-${n}@example.com`;
const token = () => randomBytes(32).toString('hex');

const TABLES = [
  'cloudflare_connections',
  'cloudflare_zones',
  'cloudflare_domain_links',
  'ai_bot_sites',
  'ai_bot_intentional_blocks',
  'ai_bot_daily',
  'ai_bot_page_daily',
] as const;

/** The names drizzle-kit gives, as in migrations/0037_ai_bots.sql. */
const CONSTRAINTS = [
  'cloudflare_connections_user_id_users_id_fk',
  'cloudflare_zones_connection_id_cloudflare_connections_id_fk',
  'cloudflare_zones_user_id_users_id_fk',
  'cloudflare_domain_links_domain_id_domains_id_fk',
  'cloudflare_domain_links_zone_row_id_cloudflare_zones_id_fk',
  'ai_bot_sites_domain_id_domains_id_fk',
  'ai_bot_intentional_blocks_domain_id_bot_pk',
  'ai_bot_intentional_blocks_domain_id_domains_id_fk',
  'ai_bot_intentional_blocks_created_by_users_id_fk',
  'ai_bot_daily_domain_id_source_date_bot_pk',
  'ai_bot_daily_domain_id_domains_id_fk',
  'ai_bot_page_daily_pk',
  'ai_bot_page_daily_domain_id_domains_id_fk',
];

describe.skipIf(!RUN)('AI bot tables on a real database', { timeout: TIMEOUT_MS }, () => {
  let m: {
    db: (typeof import('../db'))['db'];
    pool: (typeof import('../db'))['pool'];
    sql: (typeof import('drizzle-orm'))['sql'];
    cleanup: typeof import('../cleanupAiBots');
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
      cleanup: await import('../cleanupAiBots'),
    };
  }, TIMEOUT_MS);

  afterAll(async () => {
    if (!m) return;
    // Domains, connections, zones, links, sites and rows cascade with the user.
    await m.db.execute(m.sql`DELETE FROM users WHERE email LIKE ${`ai-bots-db-${run}-%`}`);
    await m.pool.end();
  }, TIMEOUT_MS);

  const one = async (query: ReturnType<typeof m.sql>) =>
    ((await m.db.execute(query)).rows[0] ?? {}) as Record<string, unknown>;
  const user = async (n: string, plan = 'free') =>
    (
      await one(m.sql`
      INSERT INTO users (email, name, plan) VALUES (${email(n)}, ${n}, ${plan})
      RETURNING id`)
    ).id as string;
  const domain = async (userId: string, n: string) =>
    (
      await one(m.sql`
      INSERT INTO domains (user_id, hostname, verification_token)
      VALUES (${userId}, ${`ai-bots-db-${run}-${n}.example.com`}, ${token()})
      RETURNING id`)
    ).id as string;
  const site = (domainId: string, lostAt: Date | null = null) =>
    m.db.execute(m.sql`
      INSERT INTO ai_bot_sites (domain_id, source, history_lost_at)
      VALUES (${domainId}, 'cloudflare', ${lostAt})`);
  const dayRow = (domainId: string, day: string, bot = 'GPTBot') =>
    m.db.execute(m.sql`
      INSERT INTO ai_bot_daily (domain_id, source, date, bot, read)
      VALUES (${domainId}, 'cloudflare', ${day}, ${bot}, 3)`);
  const pageRow = (domainId: string, day: string, path = '/a') =>
    m.db.execute(m.sql`
      INSERT INTO ai_bot_page_daily
        (domain_id, source, date, bot, path_hash, status, path, outcome, visits)
      VALUES (${domainId}, 'cloudflare', ${day}, 'GPTBot', ${path}, 200, ${path}, 'read', 2)`);
  /** A connection, a zone and a loaded link for a domain. */
  const link = async (userId: string, domainId: string, n: string) => {
    const conn = (
      await one(m.sql`
      INSERT INTO cloudflare_connections (user_id, cf_user_id, label, refresh_token_enc)
      VALUES (${userId}, ${`cf-${n}`}, 'test', 'not-a-token') RETURNING id`)
    ).id as string;
    const zone = (
      await one(m.sql`
      INSERT INTO cloudflare_zones (connection_id, user_id, zone_id, name)
      VALUES (${conn}, ${userId}, ${`z-${n}`}, 'example.com') RETURNING id`)
    ).id as string;
    await m.db.execute(m.sql`
      INSERT INTO cloudflare_domain_links
        (domain_id, zone_row_id, history_loaded_at, last_synced_day)
      VALUES (${domainId}, ${zone}, NOW(), '2026-12-20')`);
  };
  const count = async (table: string, domainId: string) =>
    (
      await one(
        m.sql`SELECT count(*)::int AS n FROM ${m.sql.raw(table)} WHERE domain_id = ${domainId}`,
      )
    ).n as number;
  const dayOf = (now: Date, daysAgo: number) =>
    new Date(now.getTime() - daysAgo * DAY_MS).toISOString().slice(0, 10);
  const monthsAgo = (now: Date, months: number) => {
    const d = new Date(now);
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() - months);
    return d.toISOString().slice(0, 10);
  };

  it('has every constraint under the name that drizzle-kit gives', async () => {
    const { rows } = await m.db.execute(m.sql`
      SELECT conname FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid
       WHERE t.relname IN (${m.sql.join(
         TABLES.map((t) => m.sql`${t}`),
         m.sql`, `,
       )}) AND c.contype IN ('f', 'p')`);
    const names = (rows as { conname: string }[]).map((r) => r.conname);
    for (const name of CONSTRAINTS) expect(names, name).toContain(name);
  });

  it('keeps a page row of 89 days ago and deletes one of 91 days ago', async () => {
    const now = new Date();
    const d = await domain(await user('pages'), 'pages');
    await pageRow(d, dayOf(now, 91), '/old');
    await pageRow(d, dayOf(now, 89), '/young');

    expect(await m.cleanup.purgeOldAiBotRows(now)).toBeGreaterThanOrEqual(1);

    const { rows } = await m.db.execute(
      m.sql`SELECT path FROM ai_bot_page_daily WHERE domain_id = ${d}`,
    );
    expect(rows).toEqual([{ path: '/young' }]);
  });

  it('keeps totals of 15 months ago and deletes totals of 17 months ago', async () => {
    const now = new Date();
    const d = await domain(await user('totals'), 'totals');
    await dayRow(d, monthsAgo(now, 17), 'ClaudeBot');
    await dayRow(d, monthsAgo(now, 15), 'GPTBot');

    await m.cleanup.purgeOldAiBotRows(now);

    const { rows } = await m.db.execute(m.sql`SELECT bot FROM ai_bot_daily WHERE domain_id = ${d}`);
    expect(rows).toEqual([{ bot: 'GPTBot' }]);
  });

  it('deletes the rows of a site lost 91 days ago and resets its link', async () => {
    const now = new Date();
    const u = await user('lost');
    const d = await domain(u, 'lost');
    await site(d, new Date(now.getTime() - 91 * DAY_MS));
    await link(u, d, 'lost');
    await dayRow(d, dayOf(now, 5));
    await pageRow(d, dayOf(now, 5));

    expect(await m.cleanup.purgeLostAiBots(now)).toBeGreaterThanOrEqual(1);

    expect(await count('ai_bot_daily', d)).toBe(0);
    expect(await count('ai_bot_page_daily', d)).toBe(0);
    const l = await one(
      m.sql`SELECT history_loaded_at, last_synced_day FROM cloudflare_domain_links WHERE domain_id = ${d}`,
    );
    expect(l).toEqual({ history_loaded_at: null, last_synced_day: null });
    // The site row stays with its mark, so a later run counts nothing again.
    expect(await count('ai_bot_sites', d)).toBe(1);
  });

  it('keeps the rows of a site lost 89 days ago', async () => {
    const now = new Date();
    const u = await user('recent');
    const d = await domain(u, 'recent');
    await site(d, new Date(now.getTime() - 89 * DAY_MS));
    await link(u, d, 'recent');
    await dayRow(d, dayOf(now, 5));

    await m.cleanup.purgeLostAiBots(now);

    expect(await count('ai_bot_daily', d)).toBe(1);
    const l = await one(
      m.sql`SELECT history_loaded_at IS NOT NULL AS loaded FROM cloudflare_domain_links WHERE domain_id = ${d}`,
    );
    expect(l.loaded).toBe(true);
  });

  it('marks a site whose owner lacks the feature and keeps the first date', async () => {
    const d = await domain(await user('mark'), 'mark');
    await site(d);
    const first = new Date('2026-12-01T10:00:00Z');

    await m.cleanup.markLostAiBots(first);
    await m.cleanup.markLostAiBots(new Date('2026-12-10T10:00:00Z'));

    const s = await one(m.sql`SELECT history_lost_at FROM ai_bot_sites WHERE domain_id = ${d}`);
    // A raw query gives a timestamp as text.
    expect(new Date(s.history_lost_at as string)).toEqual(first);
  });

  it('clears the mark of a site whose owner has the feature', async () => {
    const d = await domain(await user('unmark', 'internal'), 'unmark');
    await site(d, new Date('2026-12-01T10:00:00Z'));

    await m.cleanup.markLostAiBots(new Date());

    const s = await one(m.sql`SELECT history_lost_at FROM ai_bot_sites WHERE domain_id = ${d}`);
    expect(s.history_lost_at).toBeNull();
  });

  it('rejects a second row for one site, source, day and bot (the primary key)', async () => {
    const d = await domain(await user('pk'), 'pk');
    await dayRow(d, '2026-12-01');
    const err = (await dayRow(d, '2026-12-01').then(
      () => null,
      (e: unknown) => e,
    )) as { cause?: { constraint?: string } } | null;
    expect(err?.cause?.constraint).toBe('ai_bot_daily_domain_id_source_date_bot_pk');
  });

  it('removes the rows of all 7 tables with the user', async () => {
    const u = await user('cascade');
    const d = await domain(u, 'cascade');
    await site(d);
    await link(u, d, 'cascade');
    await m.db.execute(
      m.sql`INSERT INTO ai_bot_intentional_blocks (domain_id, bot, created_by) VALUES (${d}, 'GPTBot', ${u})`,
    );
    await dayRow(d, '2026-12-01');
    await pageRow(d, '2026-12-01');

    await m.db.execute(m.sql`DELETE FROM users WHERE id = ${u}`);

    for (const table of [
      'ai_bot_sites',
      'cloudflare_domain_links',
      'ai_bot_intentional_blocks',
      'ai_bot_daily',
      'ai_bot_page_daily',
    ]) {
      expect(await count(table, d), table).toBe(0);
    }
    for (const table of ['cloudflare_connections', 'cloudflare_zones']) {
      const n = (
        await one(m.sql`SELECT count(*)::int AS n FROM ${m.sql.raw(table)} WHERE user_id = ${u}`)
      ).n;
      expect(n, table).toBe(0);
    }
  });

  it('keeps a block when the user who made it is deleted (set null)', async () => {
    const owner = await user('block-owner');
    const maker = await user('block-maker');
    const d = await domain(owner, 'block');
    await m.db.execute(
      m.sql`INSERT INTO ai_bot_intentional_blocks (domain_id, bot, created_by) VALUES (${d}, 'GPTBot', ${maker})`,
    );

    await m.db.execute(m.sql`DELETE FROM users WHERE id = ${maker}`);

    const b = await one(
      m.sql`SELECT created_by FROM ai_bot_intentional_blocks WHERE domain_id = ${d}`,
    );
    expect(b).toEqual({ created_by: null });
  });
});
