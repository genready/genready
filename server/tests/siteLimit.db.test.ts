import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

/**
 * The SQL of applySiteLimit, saveSitePick and liveSiteCount, which a mock
 * cannot prove. Runs only with WP_DB_TESTS=1 against the e2e test database in
 * ~/.genready-e2e-db. Never prints the URL. Every row carries the run ID and
 * goes in afterAll.
 */
const RUN = process.env.WP_DB_TESTS === '1';
const TIMEOUT_MS = 60_000;
const run = randomBytes(4).toString('hex');
const email = (n: string) => `site-limit-db-${run}-${n}@example.com`;
const host = (n: string, i: number) => `site-limit-db-${run}-${n}-${i}.example.com`;
const T0 = Date.UTC(2026, 0, 1);

describe.skipIf(!RUN)('site limit on a real database', { timeout: TIMEOUT_MS }, () => {
  let m: {
    db: (typeof import('../db'))['db'];
    pool: (typeof import('../db'))['pool'];
    sql: (typeof import('drizzle-orm'))['sql'];
    limit: typeof import('../services/siteLimit');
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
      limit: await import('../services/siteLimit'),
    };
  }, TIMEOUT_MS);

  afterAll(async () => {
    if (!m) return;
    // Domains cascade with the user.
    await m.db.execute(m.sql`DELETE FROM users WHERE email LIKE ${`site-limit-db-${run}-%`}`);
    await m.pool.end();
  }, TIMEOUT_MS);

  /** A user with `count` live sites, created one day apart, oldest first. */
  const account = async (
    n: string,
    plan: string,
    count: number,
    trialEndsAt: Date | null = null,
  ) => {
    const { rows } = await m.db.execute(m.sql`
      INSERT INTO users (email, name, plan, trial_ends_at)
      VALUES (${email(n)}, ${n}, ${plan}, ${trialEndsAt}) RETURNING id`);
    const userId = (rows[0] as { id: string }).id;
    const ids: string[] = [];
    for (let i = 0; i < count; i++) {
      const created = new Date(T0 + i * 86_400_000);
      const { rows: d } = await m.db.execute(m.sql`
        INSERT INTO domains (user_id, hostname, verification_token, created_at)
        VALUES (${userId}, ${host(n, i)}, ${randomBytes(8).toString('hex')}, ${created})
        RETURNING id`);
      ids.push((d[0] as { id: string }).id);
    }
    return { userId, ids };
  };
  const pausedAtOf = async (userId: string) => {
    const { rows } = await m.db.execute(
      m.sql`SELECT id, paused_at FROM domains WHERE user_id = ${userId} ORDER BY created_at`,
    );
    return rows as { id: string; paused_at: Date | null }[];
  };

  it('pauses the sites over the plan limit and keeps the data', async () => {
    const { userId, ids } = await account('pause', 'pro1', 3);
    const now = new Date('2026-06-01T10:00:00Z');

    const result = await m.limit.applySiteLimit(userId, now);

    expect(result.resumed).toEqual([]);
    expect([...result.paused].sort()).toEqual([ids[1], ids[2]].sort());
    const rows = await pausedAtOf(userId);
    expect(rows).toHaveLength(3);
    expect(rows[0].paused_at).toBeNull();
    expect(new Date(rows[1].paused_at as Date)).toEqual(now);
    expect(await m.limit.liveSiteCount(userId)).toEqual({ active: 1, paused: 2 });
  });

  it('keeps the picked site and saves the pick without duplicates', async () => {
    const { userId, ids } = await account('pick', 'pro1', 3);
    await m.limit.saveSitePick(userId, [ids[2], ids[2]]);

    await m.limit.applySiteLimit(userId, new Date('2026-06-01T10:00:00Z'));

    const rows = await pausedAtOf(userId);
    expect(rows.map((r) => r.paused_at === null)).toEqual([false, false, true]);
    const { rows: u } = await m.db.execute(m.sql`SELECT site_pick FROM users WHERE id = ${userId}`);
    expect((u[0] as { site_pick: string[] }).site_pick).toEqual([ids[2]]);
  });

  it('is idempotent and keeps the first pause time', async () => {
    const { userId } = await account('idem', 'pro1', 3);
    await m.limit.applySiteLimit(userId, new Date('2026-06-01T10:00:00Z'));
    const first = await pausedAtOf(userId);

    const again = await m.limit.applySiteLimit(userId, new Date('2026-06-02T10:00:00Z'));

    expect(again).toEqual({ paused: [], resumed: [] });
    expect(await pausedAtOf(userId)).toEqual(first);
  });

  it('resumes paused sites when an agency trial ends', async () => {
    const trialEnd = new Date('2026-06-10T00:00:00Z');
    const { userId, ids } = await account('trial', 'agency25', 12, trialEnd);

    const during = await m.limit.applySiteLimit(userId, new Date(trialEnd.getTime() - 86_400_000));
    expect([...during.paused].sort()).toEqual([ids[10], ids[11]].sort());
    expect(during.resumed).toEqual([]);

    const after = await m.limit.applySiteLimit(userId, new Date(trialEnd.getTime() + 60_000));
    expect([...after.resumed].sort()).toEqual([ids[10], ids[11]].sort());
    expect(after.paused).toEqual([]);
    expect(await m.limit.liveSiteCount(userId)).toEqual({ active: 12, paused: 0 });
  });

  it('never pauses for an internal account', async () => {
    const { userId } = await account('internal', 'internal', 4);

    expect(await m.limit.applySiteLimit(userId)).toEqual({ paused: [], resumed: [] });
    expect(await m.limit.liveSiteCount(userId)).toEqual({ active: 4, paused: 0 });
  });

  it('does not count archived sites and skips an unknown user', async () => {
    const { userId, ids } = await account('archived', 'pro1', 2);
    await m.db.execute(m.sql`UPDATE domains SET archived_at = now() WHERE id = ${ids[0]}`);

    expect(await m.limit.applySiteLimit(userId)).toEqual({ paused: [], resumed: [] });
    expect(await m.limit.liveSiteCount(userId)).toEqual({ active: 1, paused: 0 });
    expect(await m.limit.applySiteLimit('00000000-0000-4000-8000-000000000000')).toEqual({
      paused: [],
      resumed: [],
    });
  });

  it('lists the live sites with their names and pause state, not the archived ones', async () => {
    const { userId, ids } = await account('list', 'pro3', 3);
    await m.db.execute(m.sql`UPDATE domains SET archived_at = now() WHERE id = ${ids[0]}`);
    await m.db.execute(m.sql`UPDATE domains SET paused_at = now() WHERE id = ${ids[2]}`);

    const sites = (await m.limit.listLiveSites(userId)).sort(
      (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
    );

    expect(sites.map((s) => s.id)).toEqual([ids[1], ids[2]]);
    expect(sites[0].hostname).toBe(host('list', 1));
    expect(sites[0].pausedAt).toBeNull();
    expect(sites[1].pausedAt).toBeInstanceOf(Date);
  });
});
