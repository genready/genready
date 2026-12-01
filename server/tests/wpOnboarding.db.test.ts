import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

/**
 * The SQL that the mocked suites cannot prove: unique indexes, row locks,
 * the conditional delete and COALESCE. Runs only with WP_DB_TESTS=1, and
 * only when DATABASE_URL is the e2e test database in ~/.genready-e2e-db.
 * Never prints the URL. Every row it makes carries the run ID and goes in
 * afterAll.
 */
const RUN = process.env.WP_DB_TESTS === '1';
const DAY = 24 * 60 * 60 * 1000;
const NETWORK_TIMEOUT_MS = 60_000;
const EVENT_TYPE = 'wp_db_test';
const run = randomBytes(4).toString('hex');
const email = (n: string) => `wp-db-${run}-${n}@example.com`;
const host = (n: string) => `wp-db-${run}-${n}.example.com`;
const runHostPattern = `wp-db-${run}-%`;

describe.skipIf(!RUN)(
  'WordPress onboarding on a real database',
  { timeout: NETWORK_TIMEOUT_MS },
  () => {
    let m: {
      db: (typeof import('../db'))['db'];
      pool: (typeof import('../db'))['pool'];
      orm: typeof import('drizzle-orm');
      auth: typeof import('@shared/schemas/auth');
      reports: typeof import('@shared/schemas/reports');
      domainsSchema: typeof import('@shared/schemas/domains');
      api: typeof import('@shared/schemas/api');
      analytics: typeof import('@shared/schemas/analytics');
      accounts: typeof import('../services/wpOnboarding/accounts');
      scans: typeof import('../services/wpOnboarding/anonymousScans');
      tokens: typeof import('../services/wpOnboarding/scanTokens');
      claims: typeof import('../repositories/userClaims');
      cleanup: typeof import('../jobs/unclaimedAccountCleanup');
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
        orm: await import('drizzle-orm'),
        auth: await import('@shared/schemas/auth'),
        reports: await import('@shared/schemas/reports'),
        domainsSchema: await import('@shared/schemas/domains'),
        api: await import('@shared/schemas/api'),
        analytics: await import('@shared/schemas/analytics'),
        accounts: await import('../services/wpOnboarding/accounts'),
        scans: await import('../services/wpOnboarding/anonymousScans'),
        tokens: await import('../services/wpOnboarding/scanTokens'),
        claims: await import('../repositories/userClaims'),
        cleanup: await import('../jobs/unclaimedAccountCleanup'),
      };
    }, NETWORK_TIMEOUT_MS);

    afterAll(async () => {
      if (!m) return;
      const { sql } = m.orm;
      // app_events.user_id is ON DELETE SET NULL, so its rows go first.
      await m.db.execute(sql`DELETE FROM app_events WHERE event_type = ${EVENT_TYPE}`);
      // Domains, keys, reset tokens and owned reports cascade with the user.
      await m.db.execute(sql`DELETE FROM users WHERE email LIKE ${runHostPattern}`);
      // Reports nobody owns; their wp_anonymous_scans rows cascade.
      await m.db.execute(
        sql`DELETE FROM analysis_reports WHERE url LIKE ${`https://${runHostPattern}`}`,
      );
      await m.pool.end();
    }, NETWORK_TIMEOUT_MS);

    const account = (n: string, tokenHashes: string[] = []) =>
      m.accounts.createWordpressAccount({
        email: email(n),
        host: host(n),
        pluginVersion: '1.0.0',
        tokenHashes,
      });
    const userRow = async (id: string) =>
      (await m.db.select().from(m.auth.users).where(m.orm.eq(m.auth.users.id, id)))[0];
    const usersWithEmail = (address: string) =>
      m.db.select().from(m.auth.users).where(m.orm.eq(m.auth.users.email, address));
    const reportOwner = async (reportId: string) =>
      (
        await m.db
          .select({ userId: m.reports.analysisReports.userId })
          .from(m.reports.analysisReports)
          .where(m.orm.eq(m.reports.analysisReports.id, reportId))
      )[0];
    const scanTokenRow = async (reportId: string) =>
      (
        await m.db
          .select()
          .from(m.reports.wpAnonymousScans)
          .where(m.orm.eq(m.reports.wpAnonymousScans.reportId, reportId))
      )[0];
    const ageScanToken = (reportId: string, days: number) =>
      m.db
        .update(m.reports.wpAnonymousScans)
        .set({ createdAt: new Date(Date.now() - days * DAY) })
        .where(m.orm.eq(m.reports.wpAnonymousScans.reportId, reportId));
    const plainUser = async (n: string) =>
      (
        await m.db
          .insert(m.auth.users)
          .values({ email: email(n), name: n })
          .returning({ id: m.auth.users.id })
      )[0].id;

    it('has migration 0023 applied', async () => {
      const { sql } = m.orm;
      const len = await m.db.execute(
        sql`SELECT character_maximum_length AS len FROM information_schema.columns WHERE table_name = 'domains' AND column_name = 'verification_method'`,
      );
      expect(Number((len.rows[0] as { len: number }).len)).toBe(16);
      const table = await m.db.execute(sql`SELECT to_regclass('public.wp_anonymous_scans') AS t`);
      expect((table.rows[0] as { t: string | null }).t).toBe('wp_anonymous_scans');
    });

    it('makes one account when two requests race with the same email and host', async () => {
      const input = {
        email: email('race'),
        host: host('race'),
        pluginVersion: '1.0.0',
        tokenHashes: [],
      };
      const results = await Promise.all([
        m.accounts.createWordpressAccount(input),
        m.accounts.createWordpressAccount(input),
      ]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(results.find((r) => !r.ok)).toEqual({ ok: false, reason: 'account_exists' });
      expect(await usersWithEmail(input.email)).toHaveLength(1);
      const { sql } = m.orm;
      const domainRows = await m.db.execute(
        sql`SELECT id FROM domains WHERE hostname = ${input.host}`,
      );
      expect(domainRows.rows).toHaveLength(1);
    });

    it('gives verified_elsewhere to a second email for the same host, with no second user', async () => {
      const h = host('same');
      const results = await Promise.all([
        m.accounts.createWordpressAccount({
          email: email('same-a'),
          host: h,
          pluginVersion: null,
          tokenHashes: [],
        }),
        m.accounts.createWordpressAccount({
          email: email('same-b'),
          host: h,
          pluginVersion: null,
          tokenHashes: [],
        }),
      ]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(results.find((r) => !r.ok)).toEqual({ ok: false, reason: 'verified_elsewhere' });
      const { sql } = m.orm;
      const users = await m.db.execute(
        sql`SELECT id FROM users WHERE email IN (${email('same-a')}, ${email('same-b')})`,
      );
      expect(users.rows).toHaveLength(1);
      const keys = await m.db.execute(
        sql`SELECT id FROM api_keys WHERE name = ${m.accounts.keyNameFor(h)}`,
      );
      expect(keys.rows).toHaveLength(1);
    });

    it('rolls back the user, site, adoption, key and token when the transaction fails at the end', async () => {
      const h = host('rollback');
      const scan = await m.scans.startAnonymousScan({
        url: `https://${h}/`,
        host: h,
        pluginVersion: '1.0.0',
      });
      const input = {
        email: email('rollback'),
        host: h,
        pluginVersion: '1.0.0',
        tokenHashes: [m.tokens.hashScanToken(scan.scanToken)],
      };
      // Every step of createAccountSteps runs, then the transaction throws.
      const realTransaction = m.db.transaction.bind(m.db);
      let inside: { userId: string; domainId: string; resetToken: string } | null = null;
      const spy = vi.spyOn(m.db, 'transaction').mockImplementationOnce(((
        steps: (tx: unknown) => Promise<typeof inside>,
      ) =>
        realTransaction(async (tx) => {
          inside = await steps(tx);
          throw new Error('forced failure after every step');
        })) as unknown as typeof m.db.transaction);
      try {
        await expect(m.accounts.createWordpressAccount(input)).rejects.toThrow(
          'forced failure after every step',
        );
      } finally {
        spy.mockRestore();
      }

      expect(inside).not.toBeNull();
      const made = inside!;
      const { eq } = m.orm;
      expect(await userRow(made.userId)).toBeUndefined();
      expect(await usersWithEmail(input.email)).toEqual([]);
      expect(
        await m.db
          .select()
          .from(m.domainsSchema.domains)
          .where(eq(m.domainsSchema.domains.id, made.domainId)),
      ).toEqual([]);
      expect(
        await m.db.select().from(m.api.apiKeys).where(eq(m.api.apiKeys.userId, made.userId)),
      ).toEqual([]);
      expect(
        await m.db
          .select()
          .from(m.auth.passwordResetTokens)
          .where(eq(m.auth.passwordResetTokens.token, made.resetToken)),
      ).toEqual([]);
      expect((await reportOwner(scan.scanId)).userId).toBeNull();
      expect(await scanTokenRow(scan.scanId)).toBeDefined();
      expect(await m.scans.readAnonymousScan(scan.scanId, scan.scanToken)).not.toBeNull();

      // Nothing half-done blocks a retry: the same email, host and scan work.
      const retry = await m.accounts.createWordpressAccount(input);
      expect(retry.ok).toBe(true);
      if (!retry.ok) return;
      expect(retry.adoptedScanIds).toEqual([scan.scanId]);
    });

    it('adopts a scan of its host once, ignores other tokens, and ends the token', async () => {
      const h = host('adopt');
      const start = (url: string, scanHost: string) =>
        m.scans.startAnonymousScan({ url, host: scanHost, pluginVersion: '1.0.0' });
      const mine = await start(`https://${h}/`, h);
      const other = await start(`https://${host('other')}/`, host('other'));
      const expired = await start(`https://${h}/old/`, h);
      const owned = await start(`https://${h}/owned/`, h);
      await ageScanToken(expired.scanId, 31);
      const owner = await plainUser('owner');
      await m.db
        .update(m.reports.analysisReports)
        .set({ userId: owner })
        .where(m.orm.eq(m.reports.analysisReports.id, owned.scanId));
      const unknownHash = m.tokens.hashScanToken(m.tokens.newScanToken());

      const created = await m.accounts.createWordpressAccount({
        email: email('adopt'),
        host: h,
        pluginVersion: null,
        tokenHashes: [
          ...[mine, other, expired, owned].map((s) => m.tokens.hashScanToken(s.scanToken)),
          unknownHash,
        ],
      });
      expect(created.ok).toBe(true);
      if (!created.ok) return;
      expect(created.adoptedScanIds).toEqual([mine.scanId]);
      expect((await reportOwner(mine.scanId)).userId).toBe(created.userId);
      expect(await scanTokenRow(mine.scanId)).toBeUndefined();
      expect(await m.scans.readAnonymousScan(mine.scanId, mine.scanToken)).toBeNull();

      // Another host: still readable, still nobody's.
      expect(await m.scans.readAnonymousScan(other.scanId, other.scanToken)).not.toBeNull();
      expect((await reportOwner(other.scanId)).userId).toBeNull();
      // Older than 30 days: not adopted, token row left for the purge.
      expect(await m.scans.readAnonymousScan(expired.scanId, expired.scanToken)).toBeNull();
      expect((await reportOwner(expired.scanId)).userId).toBeNull();
      expect(await scanTokenRow(expired.scanId)).toBeDefined();
      // Owned by another account: not taken.
      expect((await reportOwner(owned.scanId)).userId).toBe(owner);
      expect(await scanTokenRow(owned.scanId)).toBeDefined();
    });

    it('sets claimed_at once on a reset, and never on an ordinary account', async () => {
      const created = await account('claim');
      if (!created.ok) throw new Error('setup failed');
      expect(await m.claims.setPasswordAndClaim(created.userId, 'hash-1')).toBe(true);
      const first = (await userRow(created.userId)).claimedAt;
      await new Promise((r) => setTimeout(r, 50));
      await m.claims.setPasswordAndClaim(created.userId, 'hash-2');
      const second = await userRow(created.userId);
      expect(first).not.toBeNull();
      expect(second.claimedAt!.getTime()).toBe(first!.getTime());
      expect(second.password).toBe('hash-2');

      const plain = await plainUser('plain');
      expect(await m.claims.setPasswordAndClaim(plain, 'hash')).toBe(true);
      const plainRow = await userRow(plain);
      expect(plainRow.password).toBe('hash');
      expect(plainRow.claimedAt).toBeNull();
    });

    it('claims with Google once and keeps an avatar that is already set', async () => {
      const created = await account('google');
      if (!created.ok) throw new Error('setup failed');
      await m.db
        .update(m.auth.users)
        .set({ avatar: 'https://example.com/kept.png' })
        .where(m.orm.eq(m.auth.users.id, created.userId));
      const claimed = await m.claims.claimWithGoogle(
        created.userId,
        `g-${run}`,
        'https://lh3.googleusercontent.com/new.png',
      );
      expect(claimed?.googleId).toBe(`g-${run}`);
      expect(claimed?.claimedAt).not.toBeNull();
      expect(claimed?.avatar).toBe('https://example.com/kept.png');
      expect(await m.claims.claimWithGoogle(created.userId, `h-${run}`, null)).toBeNull();
      const after = await userRow(created.userId);
      expect(after.googleId).toBe(`g-${run}`);
      expect(after.claimedAt!.getTime()).toBe(claimed!.claimedAt!.getTime());
    });

    it('deletes only the account that meets every condition, with its site, key and reports', async () => {
      const old = new Date(Date.now() - 31 * DAY);
      const cutoff = new Date(Date.now() - 30 * DAY);
      const created = await account('eligible', []);
      if (!created.ok) throw new Error('setup failed');
      await m.db
        .update(m.auth.users)
        .set({ createdAt: old })
        .where(m.orm.eq(m.auth.users.id, created.userId));
      const [ownReport] = await m.db
        .insert(m.reports.analysisReports)
        .values({ url: `https://${host('eligible')}/`, userId: created.userId })
        .returning({ id: m.reports.analysisReports.id });
      const make = async (n: string, over: Record<string, unknown>) =>
        (
          await m.db
            .insert(m.auth.users)
            .values({ email: email(n), name: n, createdVia: 'wordpress', createdAt: old, ...over })
            .returning({ id: m.auth.users.id })
        )[0].id;
      const others = [
        await make('claimed', { claimedAt: new Date() }),
        await make('password', { password: 'x' }),
        await make('googleid', { googleId: `k-${run}` }),
        await make('pro', { plan: 'pro' }),
        await make('agency', { plan: 'agency' }),
        await make('internal', { plan: 'internal' }),
        await make('admin', { role: 'admin' }),
        await make('young', { createdAt: new Date() }),
        await make('web', { createdVia: null }),
        // One second on the young side of the cutoff.
        await make('edge-young', { createdAt: new Date(cutoff.getTime() + 1000) }),
      ];
      // One second on the old side of the cutoff.
      const edgeOld = await make('edge-old', { createdAt: new Date(cutoff.getTime() - 1000) });

      const candidates = (await m.cleanup.defaultCleanupDeps.findCandidates(cutoff, 10_000)).map(
        (c) => c.id,
      );
      expect(candidates).toContain(created.userId);
      expect(candidates).toContain(edgeOld);
      for (const id of others) expect(candidates).not.toContain(id);
      for (const id of others)
        expect(await m.cleanup.defaultCleanupDeps.deleteRows(id, cutoff)).toBe(false);
      for (const id of others) expect(await userRow(id)).toBeDefined();

      expect(await m.cleanup.defaultCleanupDeps.deleteRows(edgeOld, cutoff)).toBe(true);
      expect(await userRow(edgeOld)).toBeUndefined();
      expect(await m.cleanup.defaultCleanupDeps.deleteRows(created.userId, cutoff)).toBe(true);
      expect(await userRow(created.userId)).toBeUndefined();
      const { eq } = m.orm;
      expect(
        await m.db
          .select()
          .from(m.domainsSchema.domains)
          .where(eq(m.domainsSchema.domains.userId, created.userId)),
      ).toEqual([]);
      expect(
        await m.db.select().from(m.api.apiKeys).where(eq(m.api.apiKeys.userId, created.userId)),
      ).toEqual([]);
      expect(await reportOwner(ownReport.id)).toBeUndefined();
    });

    it('keeps an account claimed between the select and the delete, with its events', async () => {
      const old = new Date(Date.now() - 31 * DAY);
      const created = await account('late-claim');
      if (!created.ok) throw new Error('setup failed');
      await m.db
        .update(m.auth.users)
        .set({ createdAt: old })
        .where(m.orm.eq(m.auth.users.id, created.userId));
      await m.db
        .insert(m.analytics.appEvents)
        .values({ userId: created.userId, eventType: EVENT_TYPE });
      const cutoff = new Date(Date.now() - 30 * DAY);
      const candidates = (await m.cleanup.defaultCleanupDeps.findCandidates(cutoff, 10_000)).map(
        (c) => c.id,
      );
      expect(candidates).toContain(created.userId);

      await m.claims.setPasswordAndClaim(created.userId, 'hash');
      expect(await m.cleanup.defaultCleanupDeps.deleteRows(created.userId, cutoff)).toBe(false);
      expect(await userRow(created.userId)).toBeDefined();
      // The app_events delete ran first in the transaction; the rollback keeps the row.
      const events = await m.db
        .select()
        .from(m.analytics.appEvents)
        .where(m.orm.eq(m.analytics.appEvents.userId, created.userId));
      expect(events).toHaveLength(1);
    });

    it('removes scan tokens older than the cutoff and keeps their reports', async () => {
      // A cutoff far in the past keeps the global purge away from real scans that
      // pass 30 days on the shared test database. The job sets the 30 days.
      const cutoff = new Date(Date.now() - 365 * DAY);
      const { sql } = m.orm;
      // The purge is global. Refuse to run if it would remove rows no test run made.
      // Rows of an earlier, interrupted run (aged, never cleaned) are fair game.
      const foreign = await m.db.execute(
        sql`SELECT count(*)::int AS n FROM wp_anonymous_scans WHERE created_at < ${cutoff.toISOString()} AND host NOT LIKE ${'wp-db-%.example.com'}`,
      );
      expect((foreign.rows[0] as { n: number }).n).toBe(0);

      const h = host('purge');
      const start = (path: string) =>
        m.scans.startAnonymousScan({ url: `https://${h}${path}`, host: h, pluginVersion: '1.0.0' });
      const stale = await start('/stale/');
      const fresh = await start('/fresh/');
      await ageScanToken(stale.scanId, 366);

      const removed = await m.cleanup.defaultCleanupDeps.purgeScanTokens(cutoff);
      expect(removed).toBeGreaterThanOrEqual(1);
      expect(await scanTokenRow(stale.scanId)).toBeUndefined();
      expect(await reportOwner(stale.scanId)).toEqual({ userId: null });
      expect(await scanTokenRow(fresh.scanId)).toBeDefined();
      expect(await m.scans.readAnonymousScan(fresh.scanId, fresh.scanToken)).not.toBeNull();
    });
  },
);
