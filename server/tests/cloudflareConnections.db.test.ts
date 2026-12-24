import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

/**
 * The parts of the Cloudflare connections that the in-memory fake cannot prove: the row
 * locks, the upserts and the cascades. Runs only with WP_DB_TESTS=1
 * against the e2e test database in ~/.genready-e2e-db, after migrations/0037_ai_bots.sql is
 * applied. Never prints the URL. Cloudflare is mocked: no request leaves the machine. Every
 * row hangs off a user of this run and goes in afterAll.
 */
const RUN = process.env.WP_DB_TESTS === '1';
const TIMEOUT_MS = 60_000;
const run = randomBytes(4).toString('hex');
const email = (n: string) => `cf-conn-db-${run}-${n}@example.com`;
/** A zone name of this run. A verified hostname is unique in the whole database. */
const zoneName = (n: string) => `cf-conn-db-${run}-${n}.example`;

const cf = vi.hoisted(() => ({
  refreshTokens: vi.fn(),
  revokeToken: vi.fn(async (_token: string) => undefined),
  readIdentity: vi.fn(),
  listZones: vi.fn(),
}));
vi.mock('../services/aiBots/cloudflareClient', async () => ({
  ...(await vi.importActual<object>('../services/aiBots/cloudflareClient')),
  ...cf,
}));

describe.skipIf(!RUN)('Cloudflare connections on a real database', { timeout: TIMEOUT_MS }, () => {
  let m: {
    db: (typeof import('../db'))['db'];
    pool: (typeof import('../db'))['pool'];
    sql: (typeof import('drizzle-orm'))['sql'];
    decryptSecret: (typeof import('../lib/crypto'))['decryptSecret'];
    encryptSecret: (typeof import('../lib/crypto'))['encryptSecret'];
    connections: typeof import('../services/aiBots/connections');
    tokens: typeof import('../services/aiBots/connectionTokens');
  };
  const savedKey = process.env.CLOUDFLARE_TOKEN_KEY;

  /** The refresh tokens the fake Cloudflare accepts. Each one works once. */
  let valid: Set<string>;
  let refreshes: number;

  beforeAll(async () => {
    const testUrl = readFileSync(join(homedir(), '.genready-e2e-db'), 'utf8').trim();
    if (!testUrl || process.env.DATABASE_URL !== testUrl) {
      throw new Error('Refusing to run: DATABASE_URL is not the e2e test database.');
    }
    process.env.CLOUDFLARE_TOKEN_KEY = randomBytes(32).toString('hex');
    const dbModule = await import('../db');
    m = {
      db: dbModule.db,
      pool: dbModule.pool,
      sql: (await import('drizzle-orm')).sql,
      decryptSecret: (await import('../lib/crypto')).decryptSecret,
      encryptSecret: (await import('../lib/crypto')).encryptSecret,
      connections: await import('../services/aiBots/connections'),
      tokens: await import('../services/aiBots/connectionTokens'),
    };
  }, TIMEOUT_MS);

  beforeEach(async () => {
    const { CloudflareGrantRevokedError } = await import('../services/aiBots/cloudflareClient');
    valid = new Set();
    refreshes = 0;
    cf.refreshTokens.mockReset().mockImplementation(async (token: string) => {
      refreshes++;
      // Long enough for the second caller to find the running refresh.
      await new Promise((resolve) => setTimeout(resolve, 300));
      if (!valid.delete(token)) throw new CloudflareGrantRevokedError();
      const refreshToken = randomBytes(8).toString('hex');
      valid.add(refreshToken);
      return { accessToken: `access-${refreshes}`, refreshToken, expiresInS: 3600 };
    });
    cf.revokeToken.mockClear();
    cf.listZones.mockReset().mockResolvedValue([]);
  });

  afterAll(async () => {
    if (savedKey === undefined) delete process.env.CLOUDFLARE_TOKEN_KEY;
    else process.env.CLOUDFLARE_TOKEN_KEY = savedKey;
    if (!m) return;
    // Connections, zones, links, domains and day rows cascade with the user.
    await m.db.execute(m.sql`DELETE FROM users WHERE email LIKE ${`cf-conn-db-${run}-%`}`);
    await m.pool.end();
  }, TIMEOUT_MS);

  const all = async (query: ReturnType<typeof m.sql>) =>
    (await m.db.execute(query)).rows as Record<string, unknown>[];
  const one = async (query: ReturnType<typeof m.sql>) => (await all(query))[0] ?? {};
  const user = async (n: string) =>
    (
      await one(m.sql`
      INSERT INTO users (email, name, plan) VALUES (${email(n)}, ${n}, 'free') RETURNING id`)
    ).id as string;
  const domain = async (
    userId: string,
    hostname: string,
    over: { status?: string; archivedAt?: Date; pausedAt?: Date } = {},
  ) =>
    (
      await one(m.sql`
      INSERT INTO domains
        (user_id, hostname, verification_token, verification_status, archived_at, paused_at)
      VALUES (${userId}, ${hostname}, ${randomBytes(32).toString('hex')},
              ${over.status ?? 'verified'}, ${over.archivedAt ?? null}, ${over.pausedAt ?? null})
      RETURNING id`)
    ).id as string;
  /** Approves as the login `sub` for one account, through the real save. */
  const connect = async (userId: string, sub: string, zoneNames: string[]) => {
    cf.readIdentity.mockResolvedValue({ sub: `${run}-${sub}` });
    cf.listZones.mockResolvedValue(listed(zoneNames));
    const refreshToken = randomBytes(8).toString('hex');
    valid.add(refreshToken);
    return m.connections.saveCloudflareConnection(userId, {
      accessToken: 'access-0',
      refreshToken,
      expiresInS: 3600,
      scope: null,
    });
  };
  const listed = (names: string[]) =>
    names.map((name) => ({
      zoneId: `z-${name}`.slice(0, 64),
      name,
      plan: 'Free Website',
      accountId: 'acc-1',
      accountName: 'Acme',
    }));
  const dayRows = async (domainId: string, source: string) => {
    await m.db.execute(m.sql`
      INSERT INTO ai_bot_daily (domain_id, source, date, bot, read)
      VALUES (${domainId}, ${source}, '2026-12-20', 'GPTBot', 3)`);
    await m.db.execute(m.sql`
      INSERT INTO ai_bot_page_daily
        (domain_id, source, date, bot, path_hash, status, path, outcome, visits)
      VALUES (${domainId}, ${source}, '2026-12-20', 'GPTBot', 'h', 200, '/', 'read', 3)`);
  };
  /** The sources of the stored rows: totals first, then pages. */
  const sources = async (domainId: string) =>
    (
      await all(m.sql`
      SELECT 'total' AS kind, source FROM ai_bot_daily WHERE domain_id = ${domainId}
      UNION ALL
      SELECT 'page' AS kind, source FROM ai_bot_page_daily WHERE domain_id = ${domainId}
      ORDER BY kind DESC, source`)
    ).map((r) => `${r.kind} ${r.source}`);
  const link = (domainId: string) =>
    one(m.sql`
      SELECT z.connection_id, z.name, z.listed, l.last_error
        FROM cloudflare_domain_links l JOIN cloudflare_zones z ON z.id = l.zone_row_id
       WHERE l.domain_id = ${domainId}`);
  const stored = (connectionId: string) =>
    one(m.sql`SELECT * FROM cloudflare_connections WHERE id = ${connectionId}`);
  const count = async (table: string, connectionId: string) =>
    (
      await one(m.sql`
      SELECT count(*)::int AS n FROM ${m.sql.raw(table)} WHERE connection_id = ${connectionId}`)
    ).n;

  it('refreshes once for two parallel calls and stores the newest refresh token', async () => {
    const id = await connect(await user('parallel'), 'parallel', []);
    const tokens = await Promise.all([
      m.tokens.withCloudflareToken(id, async (t) => t),
      m.tokens.withCloudflareToken(id, async (t) => t),
    ]);
    expect(tokens).toEqual(['access-1', 'access-1']);
    expect(refreshes).toBe(1);
    const token = m.decryptSecret(
      (await stored(id)).refresh_token_enc as string,
      'CLOUDFLARE_TOKEN_KEY',
    );
    expect([...valid]).toEqual([token]);
  });

  it('waits for the refresh of another process and then uses its token', async () => {
    const id = await connect(await user('process'), 'process', []);
    let token: Promise<string> | undefined;
    // As the other process: lock the row, use the old token up, store the new one.
    await m.db.transaction(async (tx) => {
      await tx.execute(m.sql`SELECT 1 FROM cloudflare_connections WHERE id = ${id} FOR UPDATE`);
      token = m.tokens.withCloudflareToken(id, async (t) => t);
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(refreshes).toBe(0);
      valid = new Set(['from-the-other-process']);
      const enc = m.encryptSecret('from-the-other-process', 'CLOUDFLARE_TOKEN_KEY');
      await tx.execute(m.sql`
        UPDATE cloudflare_connections SET refresh_token_enc = ${enc} WHERE id = ${id}`);
    });
    expect(await token).toBe('access-1');
    expect(cf.refreshTokens).toHaveBeenCalledWith('from-the-other-process');
    expect(await stored(id)).toMatchObject({ status: 'active' });
  });

  it('an approval stores its zones, and a second one revokes the token it replaces', async () => {
    const u = await user('again');
    const zone = zoneName('again');
    const id = await connect(u, 'again', [zone]);
    expect(await count('cloudflare_zones', id)).toBe(1);
    expect(cf.revokeToken).not.toHaveBeenCalled();
    const old = m.decryptSecret(
      (await stored(id)).refresh_token_enc as string,
      'CLOUDFLARE_TOKEN_KEY',
    );

    expect(await connect(u, 'again', [zone])).toBe(id);
    expect(await count('cloudflare_zones', id)).toBe(1);
    expect(cf.revokeToken.mock.calls).toEqual([[old]]);
  });

  it('marks a refused grant revoked, and a new approval makes the same row active', async () => {
    const u = await user('revoked');
    const id = await connect(u, 'revoked', []);
    valid.clear();
    await expect(m.tokens.withCloudflareToken(id, async () => 1)).rejects.toThrow(
      'Cloudflare grant revoked',
    );
    expect(await stored(id)).toMatchObject({ status: 'revoked' });

    expect(await connect(u, 'revoked', [])).toBe(id);
    expect(await stored(id)).toMatchObject({ status: 'active', last_error: null });
    expect(await m.tokens.withCloudflareToken(id, async (t) => t)).toBe('access-2');
  });

  it('links only verified, live, not paused sites, and creates their site rows', async () => {
    const u = await user('eligible');
    const zone = zoneName('eligible');
    const id = await connect(u, 'eligible', [zone]);
    const site = await domain(u, zone);
    const others = [
      await domain(u, `a.${zone}`, { status: 'unverified' }),
      await domain(u, `b.${zone}`, { archivedAt: new Date() }),
      await domain(u, `c.${zone}`, { pausedAt: new Date() }),
    ];
    await m.connections.refreshZonesAndLinks(u);
    expect(await m.connections.connectionSites(u, id)).toEqual({
      zones: 1,
      linked: 1,
      already: 0,
      paused: 1,
    });
    expect(await link(site)).toMatchObject({ connection_id: id, name: zone });
    expect(await one(m.sql`SELECT source FROM ai_bot_sites WHERE domain_id = ${site}`)).toEqual({
      source: 'cloudflare',
    });
    for (const other of others) expect(await link(other)).toEqual({});
  });

  it('keeps everything on an empty answer, and marks a zone that is gone', async () => {
    const u = await user('gone');
    const zone = zoneName('gone');
    const id = await connect(u, 'gone', [zone]);
    const site = await domain(u, zone);
    await m.connections.refreshZonesAndLinks(u);
    await dayRows(site, 'cloudflare');
    const rows = ['total cloudflare', 'page cloudflare'];

    cf.listZones.mockResolvedValue([]);
    await m.connections.refreshZonesAndLinks(u);
    expect(await link(site)).toMatchObject({ listed: true, last_error: null });
    expect(await sources(site)).toEqual(rows);

    cf.listZones.mockResolvedValue(listed([zoneName('gone-other')]));
    await m.connections.refreshZonesAndLinks(u);
    expect(await link(site)).toMatchObject({ listed: false, last_error: 'zone_missing' });
    expect(await sources(site)).toEqual(rows);
    expect(await count('cloudflare_zones', id)).toBe(2);

    cf.listZones.mockResolvedValue(listed([zone]));
    await m.connections.refreshZonesAndLinks(u);
    expect(await link(site)).toMatchObject({ listed: true, last_error: null });
  });

  it('does not move a link when a second connection brings the same zone', async () => {
    const u = await user('second');
    const zone = zoneName('second');
    const first = await connect(u, 'second-a', [zone]);
    const site = await domain(u, zone);
    await m.connections.refreshZonesAndLinks(u);
    const second = await connect(u, 'second-b', [zone]);
    await m.connections.refreshZonesAndLinks(u);
    expect((await link(site)).connection_id).toBe(first);
    expect(await m.connections.connectionSites(u, first)).toEqual({
      zones: 1,
      linked: 1,
      already: 0,
      paused: 0,
    });
    expect(await m.connections.connectionSites(u, second)).toEqual({
      zones: 1,
      linked: 0,
      already: 1,
      paused: 0,
    });
  });

  it('moves a link that lost its access to a second connection with the same zone', async () => {
    const u = await user('heal');
    const zone = zoneName('heal');
    const first = await connect(u, 'heal-a', [zone]);
    const site = await domain(u, zone);
    await m.connections.refreshZonesAndLinks(u);
    await dayRows(site, 'cloudflare');
    await m.db.execute(m.sql`
      UPDATE cloudflare_domain_links SET last_error = 'access_lost' WHERE domain_id = ${site}`);
    await m.connections.refreshZonesAndLinks(u);
    expect(await link(site)).toMatchObject({ connection_id: first, last_error: 'access_lost' });

    const second = await connect(u, 'heal-b', [zone]);
    await m.connections.refreshZonesAndLinks(u);
    expect(await link(site)).toMatchObject({ connection_id: second, last_error: null });
    expect(await sources(site)).toEqual(['total cloudflare', 'page cloudflare']);
    expect(await m.connections.connectionSites(u, second)).toMatchObject({ linked: 1, already: 0 });
  });

  it('a new approval clears the lost access of its links, the wrong account does not', async () => {
    const u = await user('lost');
    const zone = zoneName('lost');
    const id = await connect(u, 'lost', [zone]);
    const site = await domain(u, zone);
    await m.connections.refreshZonesAndLinks(u);
    await m.db.execute(m.sql`
      UPDATE cloudflare_domain_links SET last_error = 'access_lost' WHERE domain_id = ${site}`);
    await m.db.execute(m.sql`
      UPDATE cloudflare_connections SET status = 'revoked' WHERE id = ${id}`);

    const wrong = await connect(u, 'lost-wrong', [zoneName('lost-other')]);
    await m.connections.refreshZonesAndLinks(u);
    expect(await link(site)).toMatchObject({ connection_id: id, last_error: 'access_lost' });
    expect(await m.connections.connectionSites(u, wrong)).toEqual({
      zones: 1,
      linked: 0,
      already: 0,
      paused: 0,
    });

    expect(await connect(u, 'lost', [zone])).toBe(id);
    expect(await link(site)).toMatchObject({ connection_id: id, last_error: null });
    expect(await m.connections.connectionSites(u, id)).toMatchObject({ linked: 1 });
  });

  it('disconnect deletes the Cloudflare rows and keeps those of WordPress', async () => {
    const u = await user('disconnect');
    const zone = zoneName('disconnect');
    const id = await connect(u, 'disconnect', [zone]);
    const site = await domain(u, zone);
    await m.connections.refreshZonesAndLinks(u);
    await dayRows(site, 'cloudflare');
    await dayRows(site, 'wordpress');

    await expect(
      m.connections.disconnectCloudflare(await user('stranger'), id),
    ).rejects.toBeInstanceOf(m.tokens.CloudflareConnectionNotFoundError);
    expect(await count('cloudflare_zones', id)).toBe(1);

    await m.connections.disconnectCloudflare(u, id);
    expect(await stored(id)).toEqual({});
    expect(await count('cloudflare_zones', id)).toBe(0);
    expect(await link(site)).toEqual({});
    expect(await sources(site)).toEqual(['total wordpress', 'page wordpress']);
    expect(cf.revokeToken).toHaveBeenCalledTimes(1);
  });

  it('disconnect moves the link to another active connection with the zone', async () => {
    const u = await user('move');
    const zone = zoneName('move');
    const first = await connect(u, 'move-a', [zone]);
    const site = await domain(u, zone);
    await m.connections.refreshZonesAndLinks(u);
    await dayRows(site, 'cloudflare');
    const second = await connect(u, 'move-b', [zone]);
    await m.connections.refreshZonesAndLinks(u);

    await m.connections.disconnectCloudflare(u, first);
    expect((await link(site)).connection_id).toBe(second);
    expect(await sources(site)).toEqual(['total cloudflare', 'page cloudflare']);
  });

  it('disconnect waits for a running sync write and deletes its rows', async () => {
    const u = await user('race');
    const zone = zoneName('race');
    const id = await connect(u, 'race', [zone]);
    const site = await domain(u, zone);
    await m.connections.refreshZonesAndLinks(u);

    let removed: Promise<void> | undefined;
    let done = false;
    // As the sync job writes a day: lock the link, then insert.
    await m.db.transaction(async (tx) => {
      await tx.execute(
        m.sql`SELECT 1 FROM cloudflare_domain_links WHERE domain_id = ${site} FOR UPDATE`,
      );
      removed = m.connections.disconnectCloudflare(u, id).then(() => void (done = true));
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(done).toBe(false);
      await tx.execute(m.sql`
        INSERT INTO ai_bot_daily (domain_id, source, date, bot, read)
        VALUES (${site}, 'cloudflare', '2026-12-21', 'GPTBot', 1)`);
    });
    await removed;
    expect(await sources(site)).toEqual([]);
    expect(await link(site)).toEqual({});
  });

  it('revokes also when another user has an active connection of the same login', async () => {
    const owner = await user('login-a');
    const id = await connect(owner, 'login', []);
    const other = await connect(await user('login-b'), 'login', []);
    expect((await stored(id)).cf_user_id).toBe((await stored(other)).cf_user_id);

    await m.connections.disconnectCloudflare(owner, id);
    expect(cf.revokeToken).toHaveBeenCalledTimes(1);
    expect(await stored(other)).toMatchObject({ status: 'active' });
  });

  // The switch is off here: a deletion must revoke also then.
  describe('before an account deletion', () => {
    const NAMES = ['CLIENT_ID', 'CLIENT_SECRET'].map((n) => `CLOUDFLARE_OAUTH_${n}`);
    beforeEach(() => {
      for (const name of NAMES) vi.stubEnv(name, '1');
      vi.stubEnv('CLOUDFLARE_ANALYTICS_ENABLED', '0');
    });
    afterEach(() => void vi.unstubAllEnvs());
    const lock = (tx: { execute: typeof m.db.execute }, id: string) =>
      tx.execute(m.sql`SELECT 1 FROM cloudflare_connections WHERE id = ${id} FOR UPDATE`);

    it('waits for a running refresh and revokes the token that it stored', async () => {
      const u = await user('delete');
      const id = await connect(u, 'delete', []);
      let done: Promise<void> | undefined;
      await m.db.transaction(async (tx) => {
        await lock(tx, id);
        done = m.connections.revokeAllApprovals(u);
        await new Promise((resolve) => setTimeout(resolve, 500));
        expect(cf.revokeToken).not.toHaveBeenCalled();
        const enc = m.encryptSecret('refreshed-meanwhile', 'CLOUDFLARE_TOKEN_KEY');
        await tx.execute(m.sql`
          UPDATE cloudflare_connections SET refresh_token_enc = ${enc} WHERE id = ${id}`);
      });
      await done;
      expect(cf.revokeToken.mock.calls).toEqual([['refreshed-meanwhile']]);
      expect(await stored(id)).toMatchObject({ status: 'revoked' });
    });

    it('gives up on a lock that stays, within the time of a deletion', async () => {
      const u = await user('stuck');
      const id = await connect(u, 'stuck', []);
      const start = Date.now();
      await m.db.transaction(async (tx) => {
        await lock(tx, id);
        await expect(m.connections.revokeAllApprovals(u)).rejects.toThrow();
      });
      expect(Date.now() - start).toBeLessThan(10_000);
      expect(cf.revokeToken).not.toHaveBeenCalled();
      expect(await stored(id)).toMatchObject({ status: 'active' });
    });
  });
});
