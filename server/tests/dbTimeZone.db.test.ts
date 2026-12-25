import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Pool } from '../dbTypes';
import { DB_TESTS } from './helpers/aiTrackingDb';
import { createTempDatabase, type TempDatabase } from './helpers/tempDatabase';

/**
 * A Postgres server can have any default time zone. Reports cut days in the
 * time zone of the connection, so with the `pg` driver it must be UTC.
 */
describe.skipIf(!DB_TESTS)('the time zone of a connection', { timeout: 60_000 }, () => {
  let database: TempDatabase;
  let pool: Pool;

  beforeAll(async () => {
    database = await createTempDatabase(process.env.DATABASE_URL ?? '');
    await database.set(`timezone = 'America/New_York'`);
    vi.stubEnv('DATABASE_URL', database.url);
    vi.stubEnv('DATABASE_DRIVER', 'pg');
    vi.resetModules();
    ({ pool } = await import('../db'));
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
    await database?.drop();
    vi.unstubAllEnvs();
  }, 60_000);

  it('is UTC on each new connection, whatever the server uses', async () => {
    const clients = await Promise.all([pool.connect(), pool.connect(), pool.connect()]);
    try {
      for (const client of clients) {
        const { rows } = await client.query(
          `SELECT current_setting('TimeZone') AS zone,
             date_trunc('day', timestamptz '2026-12-25 02:00:00+00')::text AS day`,
        );
        expect(rows).toEqual([{ zone: 'UTC', day: '2026-12-25 00:00:00+00' }]);
      }
    } finally {
      for (const client of clients) client.release();
    }
  });
});
