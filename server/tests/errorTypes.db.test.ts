import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

/**
 * Which error types count as known. Runs only with WP_DB_TESTS=1 against the
 * e2e test database in ~/.genready-e2e-db. Deletes its own rows.
 */
const RUN = process.env.WP_DB_TESTS === '1';
const TIMEOUT_MS = 60_000;
const run = randomBytes(4).toString('hex');

describe.skipIf(!RUN)('isKnownErrorType on a real database', { timeout: TIMEOUT_MS }, () => {
  let m: typeof import('../db') & typeof import('../services/errorTypes');
  let sql: (typeof import('drizzle-orm'))['sql'];

  beforeAll(async () => {
    const testUrl = readFileSync(join(homedir(), '.genready-e2e-db'), 'utf8').trim();
    if (!testUrl || process.env.DATABASE_URL !== testUrl) {
      throw new Error('Refusing to run: DATABASE_URL is not the e2e test database.');
    }
    ({ sql } = await import('drizzle-orm'));
    m = { ...(await import('../db')), ...(await import('../services/errorTypes')) };
  }, TIMEOUT_MS);

  afterAll(async () => {
    if (!m) return;
    await m.db.execute(sql`DELETE FROM app_events WHERE session_id = ${run}`);
    await m.pool.end();
  }, TIMEOUT_MS);

  const insert = (type: string, event: string, traffic: string | null, ageDays: number) =>
    m.db.execute(sql`
      INSERT INTO app_events (event_type, traffic, session_id, event_data, created_at)
      VALUES (${event}, ${traffic}, ${run}, ${JSON.stringify({ fingerprint: type })}::jsonb,
        now() - ${ageDays} * interval '1 day')`);

  it.each([
    ['a browser error of a person', 'client_error', 'person', 6, true],
    ['a browser error older than 7 days', 'client_error', 'person', 8, false],
    // The first person who has it is news.
    ['a browser error of a bot', 'client_error', 'bot', 0, false],
    ['a server error that a bot caused', 'server_error', 'bot', 0, true],
    ['an error without a request', 'server_error', null, 0, true],
    ['another event with this field', 'page_view', 'person', 0, false],
  ])('%s', async (name, event, traffic, ageDays, known) => {
    const type = `${run}|${name}`;
    expect(await m.isKnownErrorType(type)).toBe(false);
    await insert(type, event, traffic, ageDays);
    expect(await m.isKnownErrorType(type)).toBe(known);
  });
});
