import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

/**
 * Who can open the report of a site to everyone. The route tests mock this SQL,
 * so they cannot see a missing owner filter. Runs only with WP_DB_TESTS=1
 * against the e2e test database in ~/.genready-e2e-db. Never prints the URL.
 */
const RUN = process.env.WP_DB_TESTS === '1';
const TIMEOUT_MS = 60_000;
const run = randomBytes(4).toString('hex');

describe.skipIf(!RUN)('site sharing on a real database', { timeout: TIMEOUT_MS }, () => {
  let m: {
    db: (typeof import('../db'))['db'];
    pool: (typeof import('../db'))['pool'];
    sql: (typeof import('drizzle-orm'))['sql'];
    service: typeof import('../services/domainService');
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
      service: await import('../services/domainService'),
    };
  }, TIMEOUT_MS);

  afterAll(async () => {
    if (!m) return;
    // Domains cascade with the user.
    await m.db.execute(m.sql`DELETE FROM users WHERE email LIKE ${`site-sharing-db-${run}-%`}`);
    await m.pool.end();
  }, TIMEOUT_MS);

  const user = async (name: string) => {
    const { rows } = await m.db.execute(m.sql`
      INSERT INTO users (email, name, plan)
      VALUES (${`site-sharing-db-${run}-${name}@example.com`}, ${name}, 'pro1') RETURNING id`);
    return (rows[0] as { id: string }).id;
  };
  const site = async (userId: string, name: string, archivedAt: Date | null = null) => {
    const { rows } = await m.db.execute(m.sql`
      INSERT INTO domains (user_id, hostname, verification_token, archived_at)
      VALUES (${userId}, ${`site-sharing-db-${run}-${name}.example.com`},
              ${randomBytes(8).toString('hex')}, ${archivedAt}) RETURNING id`);
    return (rows[0] as { id: string }).id;
  };
  const isShared = async (id: string) => {
    const { rows } = await m.db.execute(m.sql`SELECT shared_at FROM domains WHERE id = ${id}`);
    return (rows[0] as { shared_at: unknown }).shared_at !== null;
  };

  it('is private at first, and the owner can share it and stop', async () => {
    const owner = await user('owner');
    const id = await site(owner, 'own');
    expect(await isShared(id)).toBe(false);
    expect(await m.service.getReadableDomain(id, undefined)).toBeNull();

    expect(await m.service.setDomainShared(id, owner, true)).toMatchObject({ id });
    expect(await isShared(id)).toBe(true);
    expect(await m.service.getReadableDomain(id, undefined)).not.toBeNull();

    await m.service.setDomainShared(id, owner, false);
    expect(await isShared(id)).toBe(false);
    expect(await m.service.getReadableDomain(id, undefined)).toBeNull();
  });

  it('refuses the site of another account and changes nothing', async () => {
    const id = await site(await user('victim'), 'victim');
    expect(await m.service.setDomainShared(id, await user('stranger'), true)).toBeNull();
    expect(await isShared(id)).toBe(false);
  });

  it('refuses a deleted site', async () => {
    const owner = await user('deleted');
    const id = await site(owner, 'deleted', new Date());
    expect(await m.service.setDomainShared(id, owner, true)).toBeNull();
    expect(await isShared(id)).toBe(false);
  });
});
