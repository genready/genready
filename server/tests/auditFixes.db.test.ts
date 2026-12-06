import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { PLANS } from '@shared/plans';

/**
 * The SQL of the audit fixes that the mocked suites cannot prove: the
 * anonymous count from RETURNING, the API credit insert-then-count, and the
 * weekly gate's hostname subquery. Runs only with WP_DB_TESTS=1 against the
 * e2e test database in ~/.genready-e2e-db. Never prints the URL. Every row
 * carries the run ID and goes in afterAll.
 */
const RUN = process.env.WP_DB_TESTS === '1';
const TIMEOUT_MS = 60_000;
/** The Free plan's monthly API credits, from the plan table. */
const FREE_CREDITS = PLANS.free.apiCallsPerMonth;
const run = randomBytes(4).toString('hex');
const email = (n: string) => `audit-db-${run}-${n}@example.com`;
const host = (n: string) => `audit-db-${run}-${n}.example.com`;
const fingerprint = (n: string) => `audit-db-${run}-${n}`;

describe.skipIf(!RUN)('audit fixes on a real database', { timeout: TIMEOUT_MS }, () => {
  let m: {
    db: (typeof import('../db'))['db'];
    pool: (typeof import('../db'))['pool'];
    sql: (typeof import('drizzle-orm'))['sql'];
    storage: (typeof import('../storage'))['storage'];
    usage: typeof import('../services/usageService');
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
      storage: (await import('../storage')).storage,
      usage: await import('../services/usageService'),
    };
  }, TIMEOUT_MS);

  afterAll(async () => {
    if (!m) return;
    const { sql } = m;
    await m.db.execute(
      sql`DELETE FROM anonymous_scans WHERE fingerprint_hash LIKE ${`audit-db-${run}-%`}`,
    );
    // Reports of an anonymous session have no user to cascade with.
    await m.db.execute(
      sql`DELETE FROM analysis_reports WHERE session_id LIKE ${`audit-db-${run}-%`}`,
    );
    // Domains, site analyses, reports and usage rows cascade with the user.
    await m.db.execute(sql`DELETE FROM users WHERE email LIKE ${`audit-db-${run}-%`}`);
    await m.pool.end();
  }, TIMEOUT_MS);

  const user = async (n: string) => {
    const { rows } = await m.db.execute(
      m.sql`INSERT INTO users (email, name) VALUES (${email(n)}, ${n}) RETURNING id`,
    );
    return (rows[0] as { id: string }).id;
  };
  const domain = async (userId: string, hostname: string, archived = false) => {
    const { rows } = await m.db.execute(m.sql`
      INSERT INTO domains (user_id, hostname, verification_token, archived_at)
      VALUES (${userId}, ${hostname}, ${randomBytes(8).toString('hex')},
              ${archived ? new Date() : null})
      RETURNING id`);
    return (rows[0] as { id: string }).id;
  };
  const siteRun = (
    userId: string,
    domainId: string,
    { status = 'complete', kind = 'full', completedPages = 5 } = {},
  ) =>
    m.db.execute(m.sql`
      INSERT INTO site_analyses (user_id, domain_id, status, kind, completed_pages)
      VALUES (${userId}, ${domainId}, ${status}, ${kind}, ${completedPages})`);
  const apiKey = async (userId: string) => {
    const { rows } = await m.db.execute(m.sql`
      INSERT INTO api_keys (user_id, key_hash, key_prefix, name)
      VALUES (${userId}, ${randomBytes(32).toString('hex')}, 'gr_test', 'audit-db')
      RETURNING id`);
    return (rows[0] as { id: string }).id;
  };
  const usedCredits = async (userId: string, apiKeyId: string, n: number) => {
    // One statement: the Free allowance is 100 rows, too many round trips one by one.
    await m.db.execute(m.sql`
      INSERT INTO api_usage_log (user_id, api_key_id, endpoint, method, status_code, response_time_ms)
      SELECT ${userId}, ${apiKeyId}, '/analyze', 'POST', 200, 10 FROM generate_series(1, ${n})`);
  };

  const report = async (owner: { userId?: string; sessionId?: string }) => {
    const { rows } = await m.db.execute(m.sql`
      INSERT INTO analysis_reports (url, user_id, session_id)
      VALUES ('https://example.com/', ${owner.userId ?? null}, ${owner.sessionId ?? null})
      RETURNING id`);
    return (rows[0] as { id: string }).id;
  };
  const exists = async (id: string) => {
    const { rows } = await m.db.execute(m.sql`SELECT 1 FROM analysis_reports WHERE id = ${id}`);
    return rows.length === 1;
  };

  it('counts anonymous scans from RETURNING, one number per parallel request', async () => {
    const fp = fingerprint('anon');
    expect(await m.storage.incrementAnonymousScan(fp)).toBe(1);
    expect(await m.storage.incrementAnonymousScan(fp)).toBe(2);

    const counts = await Promise.all(
      Array.from({ length: 5 }, () => m.storage.incrementAnonymousScan(fp)),
    );

    expect([...counts].sort((a, b) => a - b)).toEqual([3, 4, 5, 6, 7]);
    expect(await m.storage.getAnonymousScanCount(fp)).toBe(7);
  });

  it('lets no more API requests pass than the credits left, also in parallel', async () => {
    const userId = await user('credits');
    const apiKeyId = await apiKey(userId);
    // Use all but 2 of the Free plan's credits.
    await usedCredits(userId, apiKeyId, FREE_CREDITS - 2);

    const results = await Promise.all(
      Array.from({ length: 6 }, () => m.usage.reserveApiCredit('free', { userId, apiKeyId })),
    );

    const passed = results.filter((r) => r.reserved).length;
    expect(passed).toBeLessThanOrEqual(2);
    const { rows } = await m.db.execute(
      m.sql`SELECT count(*)::int AS n FROM api_usage_log WHERE user_id = ${userId}`,
    );
    // Refused requests delete their row: only the passed ones stay.
    expect((rows[0] as { n: number }).n).toBe(FREE_CREDITS - 2 + passed);
  });

  it('passes the request that takes the last credit and refuses the next one', async () => {
    const userId = await user('last');
    const apiKeyId = await apiKey(userId);
    await usedCredits(userId, apiKeyId, FREE_CREDITS - 1);

    const last = await m.usage.reserveApiCredit('free', { userId, apiKeyId });
    const next = await m.usage.reserveApiCredit('free', { userId, apiKeyId });

    expect(last).toMatchObject({
      reserved: true,
      usage: { used: FREE_CREDITS - 1, limit: FREE_CREDITS },
    });
    expect(next).toEqual({
      reserved: false,
      logId: null,
      usage: { used: FREE_CREDITS, limit: FREE_CREDITS },
    });
  });

  it('is over the API credit limit at the limit, not one credit later', async () => {
    const userId = await user('limit');
    const apiKeyId = await apiKey(userId);
    await usedCredits(userId, apiKeyId, FREE_CREDITS - 1);
    expect(await m.usage.isApiCreditOverLimit('free', userId)).toEqual({
      overLimit: false,
      usage: { used: FREE_CREDITS - 1, limit: FREE_CREDITS },
    });
    await usedCredits(userId, apiKeyId, 1);
    expect(await m.usage.isApiCreditOverLimit('free', userId)).toMatchObject({
      overLimit: true,
      usage: { used: FREE_CREDITS, limit: FREE_CREDITS },
    });
  });

  it('deletes a report only for the user who owns it', async () => {
    const owner = await user('del-owner');
    const other = await user('del-other');
    const id = await report({ userId: owner });

    expect(await m.storage.deleteReport(id, { userId: other })).toBe(false);
    expect(await exists(id)).toBe(true);
    expect(await m.storage.deleteReport(id, { userId: owner })).toBe(true);
    expect(await exists(id)).toBe(false);
  });

  it('lets a session delete its report only while no account has claimed it', async () => {
    const owner = await user('del-claimed');
    const session = `audit-db-${run}-session`;
    const claimed = await report({ userId: owner, sessionId: session });
    const unclaimed = await report({ sessionId: session });

    expect(await m.storage.deleteReport(claimed, { sessionId: session })).toBe(false);
    expect(await exists(claimed)).toBe(true);
    expect(await m.storage.deleteReport(unclaimed, { sessionId: `${session}-other` })).toBe(false);
    expect(await m.storage.deleteReport(unclaimed, { sessionId: session })).toBe(true);
    expect(await exists(unclaimed)).toBe(false);
  });

  it('matches weekly runs by hostname across archived rows, and only for this user', async () => {
    const owner = await user('weekly');
    const other = await user('weekly-other');
    const h = host('site');
    const archived = await domain(owner, h, true);
    const live = await domain(owner, h);
    const elsewhere = await domain(owner, host('elsewhere'));
    const othersSite = await domain(other, h);

    const check = () =>
      m.usage.canStartSiteAnalysis({ userId: owner, plan: 'pro', domainId: live });

    // Runs that must not count: another site, another user, a rescan, a
    // run that failed before any page.
    await siteRun(owner, elsewhere);
    await siteRun(other, othersSite);
    await siteRun(owner, live, { kind: 'rescan' });
    await siteRun(owner, live, { status: 'failed', completedPages: 0 });
    expect(await check()).toEqual({ allowed: true });

    // A run on the archived row of the same hostname counts.
    await siteRun(owner, archived);
    expect(await check()).toMatchObject({ allowed: false, reason: 'weekly_cap_reached' });
  });
});
