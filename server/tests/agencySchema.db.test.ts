import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

/**
 * The checks, keys and cascades of the agency tables (phase 3e), which a mock
 * cannot prove. Runs only with WP_DB_TESTS=1 against the e2e test database in
 * ~/.genready-e2e-db, after migrations/0036_agency.sql is applied. Never
 * prints the URL. Every row carries the run ID and goes in afterAll.
 */
const RUN = process.env.WP_DB_TESTS === '1';
const TIMEOUT_MS = 60_000;
const run = randomBytes(4).toString('hex');
const email = (n: string) => `agency-schema-db-${run}-${n}@example.com`;
const token = () => randomBytes(32).toString('hex');

describe.skipIf(!RUN)('agency tables on a real database', { timeout: TIMEOUT_MS }, () => {
  let m: {
    db: (typeof import('../db'))['db'];
    pool: (typeof import('../db'))['pool'];
    sql: (typeof import('drizzle-orm'))['sql'];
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
    };
  }, TIMEOUT_MS);

  afterAll(async () => {
    if (!m) return;
    // Members, clients, client sites and invites cascade with the user.
    await m.db.execute(m.sql`DELETE FROM users WHERE email LIKE ${`agency-schema-db-${run}-%`}`);
    await m.pool.end();
  }, TIMEOUT_MS);

  const user = async (n: string) => {
    const { rows } = await m.db.execute(m.sql`
      INSERT INTO users (email, name, plan) VALUES (${email(n)}, ${n}, 'agency')
      RETURNING id`);
    return (rows[0] as { id: string }).id;
  };
  const client = async (ownerId: string, name: string) => {
    const { rows } = await m.db.execute(m.sql`
      INSERT INTO clients (owner_id, name) VALUES (${ownerId}, ${name}) RETURNING id`);
    return (rows[0] as { id: string }).id;
  };
  const domain = async (userId: string, n: string) => {
    const { rows } = await m.db.execute(m.sql`
      INSERT INTO domains (user_id, hostname, verification_token)
      VALUES (${userId}, ${`agency-schema-db-${run}-${n}.example.com`}, ${token()})
      RETURNING id`);
    return (rows[0] as { id: string }).id;
  };
  const member = (userId: string, ownerId: string, role: string, clientId: string | null) =>
    m.db.execute(m.sql`
      INSERT INTO account_members (user_id, owner_id, role, client_id)
      VALUES (${userId}, ${ownerId}, ${role}, ${clientId})`);
  const invite = (ownerId: string, mail: string, role = 'member', clientId: string | null = null) =>
    m.db.execute(m.sql`
      INSERT INTO account_invites (owner_id, email, role, client_id, token_hash, expires_at)
      VALUES (${ownerId}, ${mail}, ${role}, ${clientId}, ${token()}, NOW() + INTERVAL '7 days')`);
  /** The insert fails on this constraint or index, not on something else. */
  const failsOn = async (insert: Promise<unknown>, name: string) => {
    const err = (await insert.then(
      () => null,
      (e: unknown) => e,
    )) as { cause?: { constraint?: string } } | null;
    expect(err, `expected a failure on ${name}`).not.toBeNull();
    expect(err?.cause?.constraint).toBe(name);
  };
  const count = async (table: string, col: string, id: string) => {
    const { rows } = await m.db.execute(
      m.sql`SELECT count(*)::int AS n FROM ${m.sql.raw(table)} WHERE ${m.sql.raw(col)} = ${id}`,
    );
    return (rows[0] as { n: number }).n;
  };

  it('accepts a member without a client and a client user with a client', async () => {
    const owner = await user('ok-owner');
    const c = await client(owner, 'Acme');
    await member(await user('ok-member'), owner, 'member', null);
    await member(await user('ok-client'), owner, 'client', c);
  });

  it('rejects a client user without a client_id', async () => {
    const owner = await user('nocl-owner');
    await failsOn(
      member(await user('nocl-u'), owner, 'client', null),
      'account_members_client_check',
    );
  });

  it('rejects a member with a client_id', async () => {
    const owner = await user('memcl-owner');
    const c = await client(owner, 'Acme');
    await failsOn(
      member(await user('memcl-u'), owner, 'member', c),
      'account_members_client_check',
    );
  });

  it('rejects a role that is not member or client', async () => {
    const owner = await user('role-owner');
    await failsOn(member(await user('role-u'), owner, 'owner', null), 'account_members_role_check');
  });

  it('rejects a user who is the owner of the team', async () => {
    const owner = await user('self');
    await failsOn(member(owner, owner, 'member', null), 'account_members_not_self_check');
  });

  it('keeps one team for one user (the primary key)', async () => {
    const o1 = await user('pk-o1');
    const o2 = await user('pk-o2');
    const c2 = await client(o2, 'Acme');
    const u = await user('pk-u');
    await member(u, o1, 'member', null);
    await failsOn(member(u, o2, 'client', c2), 'account_members_pkey');
  });

  it('rejects 2 clients of one owner that differ only in case', async () => {
    const owner = await user('name-owner');
    await client(owner, 'Acme');
    await failsOn(client(owner, 'acme'), 'uq_clients_owner_name');
    // Another owner may use the name.
    await client(await user('name-other'), 'acme');
  });

  it('gives a site to one client only', async () => {
    const owner = await user('site-owner');
    const c1 = await client(owner, 'One');
    const c2 = await client(owner, 'Two');
    const d = await domain(owner, 'site');
    await m.db.execute(m.sql`INSERT INTO client_sites (domain_id, client_id) VALUES (${d}, ${c1})`);
    await failsOn(
      m.db.execute(m.sql`INSERT INTO client_sites (domain_id, client_id) VALUES (${d}, ${c2})`),
      'client_sites_pkey',
    );
  });

  it('allows one open invite for an owner and email, and a new one after accept', async () => {
    const owner = await user('inv-owner');
    const mail = email('invited');
    await invite(owner, mail);
    await failsOn(invite(owner, mail), 'uq_account_invites_open');
    await m.db.execute(
      m.sql`UPDATE account_invites SET accepted_at = NOW() WHERE owner_id = ${owner}`,
    );
    await invite(owner, mail);
    expect(await count('account_invites', 'owner_id', owner)).toBe(2);
  });

  it('rejects an invite with an upper-case email', async () => {
    const owner = await user('upper-owner');
    await failsOn(invite(owner, email('Upper').toUpperCase()), 'account_invites_email_lower_check');
  });

  it('rejects a client invite without a client_id and a member invite with one', async () => {
    const owner = await user('invrole-owner');
    const c = await client(owner, 'Acme');
    await failsOn(invite(owner, email('a'), 'client', null), 'account_invites_client_check');
    await failsOn(invite(owner, email('b'), 'member', c), 'account_invites_client_check');
  });

  it('removes members, clients, client sites and invites with the owner', async () => {
    const owner = await user('cascade-owner');
    const c = await client(owner, 'Acme');
    const d = await domain(owner, 'cascade');
    await m.db.execute(m.sql`INSERT INTO client_sites (domain_id, client_id) VALUES (${d}, ${c})`);
    await member(await user('cascade-m'), owner, 'member', null);
    await invite(owner, email('cascade-i'));
    await m.db.execute(m.sql`DELETE FROM users WHERE id = ${owner}`);
    expect(await count('account_members', 'owner_id', owner)).toBe(0);
    expect(await count('clients', 'owner_id', owner)).toBe(0);
    expect(await count('client_sites', 'client_id', c)).toBe(0);
    expect(await count('account_invites', 'owner_id', owner)).toBe(0);
  });
});
