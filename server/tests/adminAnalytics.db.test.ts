import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import express from 'express';
import request from 'supertest';

/**
 * The SQL of the admin analytics charts, which the mocked route suites cannot
 * prove. Runs only with WP_DB_TESTS=1 against the e2e test database in
 * ~/.genready-e2e-db. Never prints the URL. Every row carries the run ID and
 * goes in afterAll.
 */
const RUN = process.env.WP_DB_TESTS === '1';
const TIMEOUT_MS = 60_000;
const run = randomBytes(4).toString('hex');
const email = `analytics-db-${run}@example.com`;
/** More than any account in the e2e database has, so the user ranks first. */
const SCANS = 30;
const EVENTS = 4;

vi.mock('../auth', () => ({
  optionalAuthenticateToken: (_req: any, _res: any, next: any) => next(),
  authenticateToken: (req: any, _res: any, next: any) => {
    req.user = { id: 'admin', role: 'admin' };
    next();
  },
  requireAdmin: (_req: any, _res: any, next: any) => next(),
}));

describe.skipIf(!RUN)('admin analytics on a real database', { timeout: TIMEOUT_MS }, () => {
  let m: {
    db: (typeof import('../db'))['db'];
    pool: (typeof import('../db'))['pool'];
    sql: (typeof import('drizzle-orm'))['sql'];
    app: express.Express;
  };
  let userId: string;

  beforeAll(async () => {
    const testUrl = readFileSync(join(homedir(), '.genready-e2e-db'), 'utf8').trim();
    if (!testUrl || process.env.DATABASE_URL !== testUrl) {
      throw new Error('Refusing to run: DATABASE_URL is not the e2e test database.');
    }
    const dbModule = await import('../db');
    const { sql } = await import('drizzle-orm');
    const app = express();
    app.use((await import('../routes/analytics')).default);
    m = { db: dbModule.db, pool: dbModule.pool, sql, app };

    const { rows } = await m.db.execute(
      sql`INSERT INTO users (email, name) VALUES (${email}, 'analytics') RETURNING id`,
    );
    userId = (rows[0] as { id: string }).id;
    await m.db.execute(sql`
      INSERT INTO analysis_reports (url, user_id)
      SELECT 'https://example.com/' || g, ${userId} FROM generate_series(1, ${SCANS}) g`);
    await m.db.execute(sql`
      INSERT INTO app_events (user_id, event_type)
      SELECT ${userId}, 'page_view' FROM generate_series(1, ${EVENTS})`);
  }, TIMEOUT_MS);

  afterAll(async () => {
    if (!m) return;
    const { sql } = m;
    await m.db.execute(sql`DELETE FROM app_events WHERE user_id = ${userId}`);
    // Reports cascade with the user.
    await m.db.execute(sql`DELETE FROM users WHERE email = ${email}`);
    await m.pool.end();
  }, TIMEOUT_MS);

  it.each(['signups', 'reports', 'active_users'])('charts %s by week', async (metric) => {
    const res = await request(m.app)
      .get('/api/admin/analytics/timeseries')
      .query({ metric, period: 'week', days: 30 });

    expect(res.status).toBe(200);
    const thisWeek = res.body.at(-1);
    expect(thisWeek).toEqual({ date: expect.any(String), value: expect.any(Number) });
    expect(thisWeek.value).toBeGreaterThan(0);
  });

  it('counts each scan of a power user once, not once per event', async () => {
    const res = await request(m.app).get('/api/admin/analytics/power-users');

    expect(res.status).toBe(200);
    const row = res.body.find((r: { id: string }) => r.id === userId);
    expect(row).toMatchObject({ email, totalScans: SCANS });
    expect(row.lastActive).not.toBeNull();
  });
});
