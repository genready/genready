import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

/**
 * The history of accounts on a real database. Runs only with WP_DB_TESTS=1
 * against the e2e test database in ~/.genready-e2e-db. Never prints the URL.
 * Every user carries the run ID. A row of a deleted account has no user, so
 * the test finds these rows by their number and deletes them.
 */
const RUN = process.env.WP_DB_TESTS === '1';
const TIMEOUT_MS = 60_000;
const run = randomBytes(4).toString('hex');
const like = `history-${run}-%@example.com`;

const { internal } = vi.hoisted(() => ({ internal: [] as string[] }));
vi.mock('../services/internalAccounts', () => ({ internalUserIds: async () => internal }));

type Row = {
  id: string;
  user_id: string | null;
  kind: string;
  from_plan: string | null;
  to_plan: string | null;
  trial: boolean | null;
  paid: boolean | null;
  detail: string | null;
  account_age_days: number | null;
  days_on_plan: number | null;
  finished_scans: number | null;
  internal: boolean;
  created_at: string;
};

describe.skipIf(!RUN)('account history on a real database', { timeout: TIMEOUT_MS }, () => {
  let m: {
    db: (typeof import('../db'))['db'];
    pool: (typeof import('../db'))['pool'];
    sql: (typeof import('drizzle-orm'))['sql'];
    history: typeof import('../services/accountHistory');
    storage: (typeof import('../storage'))['storage'];
    cleanup: typeof import('../jobs/unclaimedAccountCleanup');
    backfill: (typeof import('../../scripts/backfill-account-history'))['backfillAccountHistory'];
  };
  let userId: string;
  let count = 0;
  let firstId = 0;

  const query = async <T>(text: ReturnType<typeof m.sql>) =>
    (await m.db.execute(text)).rows as unknown as T[];
  const newUser = async (daysOld = 0, plan = 'free') => {
    const email = `history-${run}-${count++}@example.com`;
    const [row] = await query<{ id: string }>(m.sql`
      INSERT INTO users (email, name, plan, created_at)
      VALUES (${email}, 'history', ${plan}, now() - make_interval(days => ${daysOld}::int))
      RETURNING id`);
    return row.id;
  };
  const rowsOf = (id: string) =>
    query<Row>(m.sql`SELECT * FROM account_history WHERE user_id = ${id} ORDER BY id`);
  const deletedSince = (after: number) =>
    query<Row>(m.sql`
      SELECT * FROM account_history WHERE id > ${after} AND kind = 'deleted' AND account_age_days = 41`);
  const lastId = async () =>
    Number(
      (
        await query<{ id: string }>(m.sql`SELECT coalesce(max(id), 0) AS id FROM account_history`)
      )[0].id,
    );

  beforeAll(async () => {
    const testUrl = readFileSync(join(homedir(), '.genready-e2e-db'), 'utf8').trim();
    if (!testUrl || process.env.DATABASE_URL !== testUrl) {
      throw new Error('Refusing to run: DATABASE_URL is not the e2e test database.');
    }
    const [dbModule, { sql }, history, { storage }, cleanup, script] = await Promise.all([
      import('../db'),
      import('drizzle-orm'),
      import('../services/accountHistory'),
      import('../storage'),
      import('../jobs/unclaimedAccountCleanup'),
      import('../../scripts/backfill-account-history'),
    ]);
    m = {
      db: dbModule.db,
      pool: dbModule.pool,
      sql,
      history,
      storage,
      cleanup,
      backfill: script.backfillAccountHistory,
    };
    firstId = await lastId();
  }, TIMEOUT_MS);

  beforeEach(async () => {
    internal.length = 0;
    userId = await newUser();
  });

  afterAll(async () => {
    if (!m) return;
    // Our users have an age of 41 days when they are deleted. No other test uses it.
    await query(m.sql`
      DELETE FROM account_history WHERE id > ${firstId} AND account_age_days = 41 AND user_id IS NULL`);
    await query(m.sql`
      DELETE FROM account_history WHERE user_id IN (SELECT id FROM users WHERE email LIKE ${like})`);
    await query(m.sql`
      DELETE FROM app_events WHERE user_id IN (SELECT id FROM users WHERE email LIKE ${like})`);
    await query(m.sql`DELETE FROM users WHERE email LIKE ${like}`);
    await m.pool.end();
  }, TIMEOUT_MS);

  const record = (
    kind: Parameters<typeof m.history.recordAccountHistory>[0]['kind'],
    more: Partial<Parameters<typeof m.history.recordAccountHistory>[0]> = {},
  ) => m.history.recordAccountHistory({ userId, kind, ...more });

  it('keeps a sign-up and the start of a trial', async () => {
    await record('signup', { detail: 'google' });
    await record('plan_changed', { fromPlan: 'free', toPlan: 'pro1', trial: true });

    const [signup, trial] = await rowsOf(userId);
    expect(signup).toMatchObject({ kind: 'signup', detail: 'google', account_age_days: 0 });
    expect(signup).toMatchObject({ paid: null, internal: false });
    expect(trial).toMatchObject({
      kind: 'plan_changed',
      from_plan: 'free',
      to_plan: 'pro1',
      trial: true,
      paid: false,
      days_on_plan: null,
    });
  });

  it('keeps the first payment once, also when two calls come at the same time', async () => {
    await record('plan_changed', { fromPlan: 'free', toPlan: 'pro1' });
    await Promise.all([record('first_payment'), record('first_payment')]);
    await record('plan_changed', { fromPlan: 'pro1', toPlan: 'free' });

    const rows = await rowsOf(userId);
    expect(rows.map((row) => row.kind)).toEqual(['plan_changed', 'first_payment', 'plan_changed']);
    expect(rows[2]).toMatchObject({ paid: true, days_on_plan: 0 });
  });

  it('counts the days on a paid plan from the last change', async () => {
    await record('plan_changed', { fromPlan: 'free', toPlan: 'pro1' });
    await query(m.sql`
      UPDATE account_history SET created_at = now() - interval '12 days 3 hours'
      WHERE user_id = ${userId}`);
    await record('plan_changed', { fromPlan: 'pro1', toPlan: 'pro3' });
    expect((await rowsOf(userId))[1].days_on_plan).toBe(12);
  });

  it('keeps a cancellation and its end once each', async () => {
    for (const kind of [
      'cancel_undone',
      'cancel_scheduled',
      'cancel_scheduled',
      'cancel_undone',
      'cancel_undone',
      'cancel_scheduled',
    ] as const)
      await record(kind);

    expect((await rowsOf(userId)).map((row) => row.kind)).toEqual([
      'cancel_scheduled',
      'cancel_undone',
      'cancel_scheduled',
    ]);
  });

  it('starts again after a change of plan', async () => {
    await record('cancel_scheduled');
    await record('plan_changed', { fromPlan: 'pro1', toPlan: 'free' });
    await record('cancel_undone');
    await record('cancel_scheduled');
    expect((await rowsOf(userId)).map((row) => row.kind)).toEqual([
      'cancel_scheduled',
      'plan_changed',
      'cancel_scheduled',
    ]);
  });

  it('marks our own accounts', async () => {
    internal.push(userId);
    await record('signup');
    expect((await rowsOf(userId))[0].internal).toBe(true);
  });

  it('writes no row for a user that does not exist', async () => {
    const before = await lastId();
    await m.history.recordAccountHistory({
      userId: '00000000-0000-4000-8000-000000000000',
      kind: 'signup',
    });
    expect(await lastId()).toBe(before);
  });

  it('stays after the account is deleted, without its ID', async () => {
    userId = await newUser(41, 'pro1');
    await query(m.sql`
      INSERT INTO analysis_reports (url, user_id, status)
      VALUES ('https://example.com/a', ${userId}, 'complete'), ('https://example.com/b', ${userId}, 'failed')`);
    await record('plan_changed', { fromPlan: 'free', toPlan: 'pro1' });
    await record('first_payment');
    const ids = (await rowsOf(userId)).map((row) => row.id);

    const facts = await m.history.readDeletionFacts(userId);
    expect(facts).toEqual({
      plan: 'pro1',
      paid: true,
      accountAgeDays: 41,
      daysOnPlan: 0,
      finishedScans: 1,
      internal: false,
    });

    const before = await lastId();
    expect(await m.storage.deleteUser(userId)).toBe(true);
    await m.history.recordAccountDeleted(facts, 'self');

    const kept = await query<Row>(m.sql`
      SELECT * FROM account_history WHERE id IN (${ids[0]}, ${ids[1]})`);
    expect(kept.map((row) => row.user_id)).toEqual([null, null]);
    // Only the day stays: an exact time leads to the order in the payment service.
    const [deleted] = await deletedSince(before);
    for (const row of [...kept, deleted])
      expect(new Date(row.created_at).toISOString()).toMatch(/T00:00:00\.000Z$/);
    expect(await deletedSince(before)).toEqual([
      expect.objectContaining({
        user_id: null,
        from_plan: 'pro1',
        detail: 'self',
        paid: true,
        days_on_plan: 0,
        finished_scans: 1,
      }),
    ]);
  });

  it('gives no facts for a user that does not exist', async () => {
    expect(await m.history.readDeletionFacts('00000000-0000-4000-8000-000000000000')).toBeNull();
  });

  it('keeps the deletion of an account that nobody claimed, and only when it is gone', async () => {
    userId = await newUser(41);
    const before = await lastId();
    // Made by hand, not by WordPress: the cleanup keeps it.
    expect(await m.cleanup.defaultCleanupDeps.deleteRows(userId, new Date())).toBe(false);
    expect(await deletedSince(before)).toEqual([]);

    await query(m.sql`UPDATE users SET created_via = 'wordpress' WHERE id = ${userId}`);
    await record('signup', { detail: 'wordpress' });
    const [{ id }] = await rowsOf(userId);
    expect(await m.cleanup.defaultCleanupDeps.deleteRows(userId, new Date())).toBe(true);
    const [signup] = await query<Row>(m.sql`SELECT * FROM account_history WHERE id = ${id}`);
    expect(new Date(signup.created_at).toISOString()).toMatch(/T00:00:00\.000Z$/);
    expect(await deletedSince(before)).toEqual([
      expect.objectContaining({ detail: 'unclaimed', from_plan: 'free', paid: false }),
    ]);
  });

  describe('the backfill', () => {
    const only = (...ids: string[]) => ({ onlyUsers: ids });

    it('takes the time of the plan from the event, and runs again without a new row', async () => {
      userId = await newUser(20, 'pro1');
      await query(m.sql`
        INSERT INTO app_events (user_id, event_type, event_data, created_at)
        VALUES (${userId}, 'plan_started', '{"plan":"pro1"}', now() - interval '3 days')`);

      const dry = await m.backfill({ write: false, ...only(userId) });
      expect(dry).toEqual({ signup: 1, plan_changed: 1, first_payment: 1 });
      expect(await rowsOf(userId)).toEqual([]);

      expect(await m.backfill({ write: true, ...only(userId) })).toEqual(dry);
      const rows = await rowsOf(userId);
      expect(rows.map((row) => row.kind)).toEqual(['signup', 'plan_changed', 'first_payment']);
      const age = (row: Row) => Math.round((Date.now() - +new Date(row.created_at)) / 86_400_000);
      expect(rows.map(age)).toEqual([20, 3, 3]);
      expect(rows[0]).toMatchObject({ detail: 'password', account_age_days: 0 });
      expect(rows[1]).toMatchObject({
        from_plan: 'free',
        to_plan: 'pro1',
        trial: false,
        detail: 'backfill',
        account_age_days: 17,
      });
      // A payment that we only suppose looks different from a real one.
      expect(rows[2].detail).toBe('backfill');

      expect(await m.backfill({ write: true, ...only(userId) })).toEqual({
        signup: 0,
        plan_changed: 0,
        first_payment: 0,
      });
      expect(await rowsOf(userId)).toHaveLength(3);
    });

    // Between the deploy and the backfill the webhooks already write rows.
    it('adds the start and the payment of a customer who changed the plan after the deploy', async () => {
      userId = await newUser(20, 'pro3');
      await record('plan_changed', { fromPlan: 'pro1', toPlan: 'pro3' });
      await m.backfill({ write: true, ...only(userId) });
      const rows = await rowsOf(userId);
      expect(rows.map((row) => [row.kind, row.from_plan, row.to_plan, row.detail])).toEqual([
        ['plan_changed', 'pro1', 'pro3', null],
        ['signup', null, null, 'password'],
        ['plan_changed', 'free', 'pro1', 'backfill'],
        ['first_payment', null, null, 'backfill'],
      ]);
    });

    it('leaves a customer alone who started after the deploy', async () => {
      userId = await newUser(20, 'pro1');
      await record('plan_changed', { fromPlan: 'free', toPlan: 'pro1' });
      expect(await m.backfill({ write: false, ...only(userId) })).toEqual({
        signup: 1,
        plan_changed: 0,
        first_payment: 0,
      });
    });

    it('takes a login that an invite made for no sign-up', async () => {
      await query(m.sql`UPDATE users SET created_via = 'invite' WHERE id = ${userId}`);
      expect((await m.backfill({ write: false, ...only(userId) })).signup).toBe(0);
    });

    it('gives a trial no payment, a free account no plan, and names the sign-up', async () => {
      const trial = await newUser(5, 'agency10');
      await query(m.sql`
        UPDATE users SET trial_ends_at = now() + interval '2 days', google_id = ${run}
        WHERE id = ${trial}`);
      const free = await newUser(5);
      await query(m.sql`UPDATE users SET created_via = 'wordpress' WHERE id = ${free}`);
      const ours = await newUser(5, 'internal');

      await m.backfill({ write: true, ...only(trial, free, ours) });

      const trialRows = await rowsOf(trial);
      expect(trialRows.map((row) => [row.kind, row.detail])).toEqual([
        ['signup', 'google'],
        ['plan_changed', 'backfill'],
      ]);
      expect(trialRows[1].trial).toBe(true);
      expect((await rowsOf(free)).map((row) => row.detail)).toEqual(['wordpress']);
      expect((await rowsOf(ours)).map((row) => row.kind)).toEqual(['signup']);
    });
  });
});
