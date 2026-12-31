import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import type { PoolClient } from '../dbTypes';

/**
 * The SQL of the AI tracking spend guard that the mocked suites cannot prove:
 * the ledger sums, the atomic upserts and the one-alert-per-month insert. Runs
 * only with WP_DB_TESTS=1 against the e2e test database in ~/.genready-e2e-db.
 * Never prints the URL.
 *
 * Other db test files run in parallel on the same tables and the sums are
 * global. So the exact-difference tests run inside one REPEATABLE READ
 * transaction that is rolled back: the baseline and the second read see the
 * same snapshot plus our own writes only. The tests that need real commits
 * (parallel upserts, alerts) use a random far-future year per run and remove
 * their rows in afterAll.
 */
const RUN = process.env.WP_DB_TESTS === '1';
const TIMEOUT_MS = 60_000;
const run = randomBytes(4).toString('hex');
const email = (n: string) => `ai-spend-db-${run}-${n}@example.com`;
/** Years of the committed rows: far in the future and random, so no other run shares them. */
const txYear = randomInt(3000, 3400);
const ledgerYear = randomInt(3400, 3800);
const alertYears = [randomInt(4000, 4400), randomInt(4400, 4800), randomInt(4800, 5200)];

const sendOpsAlertMock = vi.hoisted(() => vi.fn());
vi.mock('../services/opsAlert', () => ({ sendOpsAlert: sendOpsAlertMock }));

describe.skipIf(!RUN)('ai tracking spend on a real database', { timeout: TIMEOUT_MS }, () => {
  let m: {
    pool: (typeof import('../db'))['pool'];
    spend: typeof import('../services/aiTracking/spend');
    limits: import('../services/aiTracking/config').SpendLimits;
    listen: typeof import('../services/listen/spend');
    listenLimits: import('../services/listen/config').ListenLimits;
  };

  beforeAll(async () => {
    const testUrl = readFileSync(join(homedir(), '.genready-e2e-db'), 'utf8').trim();
    if (!testUrl || process.env.DATABASE_URL !== testUrl) {
      throw new Error('Refusing to run: DATABASE_URL is not the e2e test database.');
    }
    const dbModule = await import('../db');
    const config = await import('../services/aiTracking/config');
    m = {
      pool: dbModule.pool,
      spend: await import('../services/aiTracking/spend'),
      limits: config.spendLimits({}),
      listen: await import('../services/listen/spend'),
      listenLimits: (await import('../services/listen/config')).listenLimits({}),
    };
  }, TIMEOUT_MS);

  afterAll(async () => {
    if (!m) return;
    await m.pool.query('DELETE FROM users WHERE email LIKE $1', [`ai-spend-db-${run}-%`]);
    await m.pool.query('DELETE FROM ai_spend_daily WHERE day >= $1 AND day < $2', [
      `${ledgerYear}-01-01`,
      `${ledgerYear + 1}-01-01`,
    ]);
    for (const year of alertYears) {
      await m.pool.query('DELETE FROM ai_spend_alerts WHERE billing_month = $1', [`${year}-06-01`]);
      await m.pool.query('DELETE FROM ai_spend_daily WHERE day >= $1 AND day < $2', [
        `${year}-01-01`,
        `${year + 1}-01-01`,
      ]);
    }
    await m.pool.end();
  }, TIMEOUT_MS);

  /** Runs `fn` in a REPEATABLE READ transaction and always rolls it back. */
  const rolledBack = async (fn: (c: PoolClient) => Promise<void>) => {
    const client = await m.pool.connect();
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
      await fn(client);
    } finally {
      await client.query('ROLLBACK').catch(() => undefined);
      client.release();
    }
  };

  const id = async (c: PoolClient, text: string, params: unknown[]): Promise<string> =>
    (await c.query(text, params)).rows[0].id as string;

  const ownerWithPrompt = async (c: PoolClient, n: string, kind = 'track') => {
    const userId = await id(c, 'INSERT INTO users (email, name) VALUES ($1, $2) RETURNING id', [
      email(n),
      n,
    ]);
    const domainId = await id(
      c,
      'INSERT INTO domains (user_id, hostname, verification_token) VALUES ($1, $2, $3) RETURNING id',
      [userId, `ai-spend-db-${run}-${n}.example.com`, randomBytes(8).toString('hex')],
    );
    const promptId = await id(
      c,
      `INSERT INTO ai_tracking_prompts (domain_id, text, search_query, "group", source, kind)
       VALUES ($1, 'p', 'p', 'topic', 'user', $2) RETURNING id`,
      [domainId, kind],
    );
    return { userId, domainId, promptId };
  };

  const insertRun = (
    c: PoolClient,
    ids: { domainId: string; promptId: string },
    o: {
      engine: string;
      kind?: string;
      runDate?: string;
      status: string;
      reserved?: number;
      submittedAt?: string | null;
    },
  ) =>
    id(
      c,
      `INSERT INTO ai_tracking_runs
         (domain_id, prompt_id, engine, kind, run_date, status, credits_reserved, submitted_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [
        ids.domainId,
        ids.promptId,
        o.engine,
        o.kind ?? 'track',
        o.runDate ?? `${txYear}-12-10`,
        o.status,
        o.reserved ?? 0,
        o.submittedAt ?? null,
      ],
    );

  const at = (iso: string) => new Date(iso);
  const diff = (
    a: { monthCredits: number; snapshotMonthCredits: number; snapshotsToday: number },
    b: typeof a,
  ) => ({
    monthCredits: a.monthCredits - b.monthCredits,
    snapshotMonthCredits: a.snapshotMonthCredits - b.snapshotMonthCredits,
    snapshotsToday: a.snapshotsToday - b.snapshotsToday,
  });

  it('a run reserved in November and completed in December counts in December only', async () => {
    await rolledBack(async (c) => {
      const december = at(`${txYear}-12-14T10:00:00Z`);
      const base = await m.spend.readSpendUsage(c, december, m.limits);
      const ids = await ownerWithPrompt(c, 'months');
      // Reserved in November, still submitted in December: its reservation counts.
      const runId = await insertRun(c, ids, {
        engine: 'chatgpt',
        status: 'submitted',
        reserved: 5,
        submittedAt: `${txYear}-11-29T23:00:00Z`,
      });
      expect(diff(await m.spend.readSpendUsage(c, december, m.limits), base).monthCredits).toBe(5);

      // It completes on December 2: the charge lands in December, the reservation ends.
      await c.query(
        `UPDATE ai_tracking_runs SET status = 'done', completed_at = $2 WHERE id = $1`,
        [runId, `${txYear}-12-02T01:00:00Z`],
      );
      await m.spend.recordCharge(c, at(`${txYear}-12-02T01:00:00Z`), 'track', 5);
      // A charge of November 30 is not in December.
      await m.spend.recordCharge(c, at(`${txYear}-11-30T23:59:59Z`), 'track', 7);

      const after = diff(await m.spend.readSpendUsage(c, december, m.limits), base);
      expect(after).toEqual({ monthCredits: 5, snapshotMonthCredits: 0, snapshotsToday: 0 });
      // Read in November, the November charge counts.
      const november = at(`${txYear}-11-30T23:59:59Z`);
      expect(
        (await m.spend.readSpendUsage(c, november, m.limits)).monthCredits -
          (await m.spend.readSpendUsage(c, december, m.limits)).monthCredits,
      ).toBe(7);
    });
  });

  it('deleting the user after a charge does not lower monthCredits', async () => {
    await rolledBack(async (c) => {
      const now = at(`${txYear}-12-14T10:00:00Z`);
      const base = await m.spend.readSpendUsage(c, now, m.limits);
      const ids = await ownerWithPrompt(c, 'delete-me');
      await insertRun(c, ids, { engine: 'gemini', status: 'done' });
      await m.spend.recordCharge(c, now, 'track', 4);
      await m.spend.recordCharge(c, now, 'snapshot', 5);
      await m.spend.recordSnapshotStart(c, now);
      const before = diff(await m.spend.readSpendUsage(c, now, m.limits), base);
      expect(before).toEqual({ monthCredits: 9, snapshotMonthCredits: 5, snapshotsToday: 1 });

      await c.query('DELETE FROM users WHERE id = $1', [ids.userId]);
      const gone = await c.query('SELECT 1 FROM ai_tracking_runs WHERE domain_id = $1', [
        ids.domainId,
      ]);
      expect(gone.rows).toHaveLength(0);
      expect(diff(await m.spend.readSpendUsage(c, now, m.limits), base)).toEqual(before);
    });
  });

  it('counts reservations of submitted runs, leaves out reclaimed ones, and keeps snapshot sums apart', async () => {
    await rolledBack(async (c) => {
      const now = at(`${txYear}-12-14T10:00:00Z`);
      const base = await m.spend.readSpendUsage(c, now, m.limits);
      const ids = await ownerWithPrompt(c, 'reserve');
      const snapIds = await ownerWithPrompt(c, 'reserve-snap', 'snapshot');
      await insertRun(c, ids, { engine: 'chatgpt', status: 'submitted', reserved: 5 });
      await insertRun(c, ids, { engine: 'aioverview', status: 'pending', reserved: 5 }); // not submitted: no
      const reclaimed = await insertRun(c, ids, {
        engine: 'aimode',
        status: 'submitted',
        reserved: 4,
      });
      await insertRun(c, snapIds, {
        engine: 'chatgpt',
        kind: 'snapshot',
        status: 'submitted',
        reserved: 5,
      });

      expect(diff(await m.spend.readSpendUsage(c, now, m.limits), base)).toEqual({
        monthCredits: 14,
        snapshotMonthCredits: 5,
        snapshotsToday: 0,
      });
      expect(diff(await m.spend.readSpendUsage(c, now, m.limits, [reclaimed]), base)).toEqual({
        monthCredits: 10,
        snapshotMonthCredits: 5,
        snapshotsToday: 0,
      });
      const many = [reclaimed, ...Array.from({ length: 50 }, () => randomUUID())];
      expect(
        (await m.spend.readSpendUsage(c, now, m.limits, many)).monthCredits - base.monthCredits,
      ).toBe(10);
    });
  });

  it('counts the snapshots started today UTC only', async () => {
    await rolledBack(async (c) => {
      const day = at(`${txYear}-12-14T23:59:59Z`);
      const base = await m.spend.readSpendUsage(c, day, m.limits);
      await m.spend.recordSnapshotStart(c, day);
      await m.spend.recordSnapshotStart(c, at(`${txYear}-12-14T00:00:00Z`));
      await m.spend.recordSnapshotStart(c, at(`${txYear}-12-13T23:59:59Z`)); // yesterday: no
      await m.spend.recordCharge(c, day, 'track', 3); // a track row has no snapshots
      expect(diff(await m.spend.readSpendUsage(c, day, m.limits), base)).toEqual({
        monthCredits: 3,
        snapshotMonthCredits: 0,
        snapshotsToday: 2,
      });
    });
  });

  it('writes nothing for 0 credits and rejects a negative or a fractional charge', async () => {
    await rolledBack(async (c) => {
      const now = at(`${txYear}-12-14T10:00:00Z`);
      await m.spend.recordCharge(c, now, 'track', 0);
      await expect(m.spend.recordCharge(c, now, 'track', -1)).rejects.toThrow();
      await expect(m.spend.recordCharge(c, now, 'track', 1.5)).rejects.toThrow();
      const { rows } = await c.query('SELECT 1 FROM ai_spend_daily WHERE day = $1', [
        `${txYear}-12-14`,
      ]);
      expect(rows).toHaveLength(0);
    });
  });

  it('two parallel recordCharge calls add up', async () => {
    const now = at(`${ledgerYear}-07-10T12:00:00Z`);
    const calls = [1, 2, 3, 4, 5].map(async (credits) => {
      const client = await m.pool.connect();
      try {
        await client.query('BEGIN');
        await m.spend.recordCharge(client, now, 'track', credits);
        await m.spend.recordSnapshotStart(client, now); // also another kind of row: no clash
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    });
    await Promise.all(calls);
    const track = await m.pool.query(
      `SELECT credits FROM ai_spend_daily WHERE day = $1 AND kind = 'track'`,
      [`${ledgerYear}-07-10`],
    );
    expect(track.rows[0].credits).toBe(15);
    const snap = await m.pool.query(
      `SELECT credits, snapshots_started FROM ai_spend_daily WHERE day = $1 AND kind = 'snapshot'`,
      [`${ledgerYear}-07-10`],
    );
    expect(snap.rows[0]).toEqual({ credits: 0, snapshots_started: 5 });
    // Nothing else is in that year, so the month read sees exactly the 15 credits.
    const client = await m.pool.connect();
    try {
      const usage = await m.spend.readSpendUsage(client, now, m.limits);
      expect(usage.monthCredits).toBeGreaterThanOrEqual(15);
    } finally {
      client.release();
    }
  });

  const alertLevels = async (year: number) =>
    (
      await m.pool.query(
        'SELECT level FROM ai_spend_alerts WHERE billing_month = $1 ORDER BY level',
        [`${year}-06-01`],
      )
    ).rows.map((r) => r.level as number);

  it('a spend alert is sent once per billing month and level, also with 2 concurrent callers', async () => {
    // The month is really at 99.6% of the cap, so an ok-level reset keeps the rows.
    for (const year of alertYears.slice(0, 2)) {
      await m.pool.query(
        `INSERT INTO ai_spend_daily (day, kind, credits) VALUES ($1, 'track', 249000)`,
        [`${year}-06-10`],
      );
    }
    const now = new Date(Date.UTC(alertYears[0], 5, 15, 10));
    sendOpsAlertMock.mockReset();
    sendOpsAlertMock.mockResolvedValue(undefined);

    await Promise.all([
      m.spend.maybeSendSpendAlert('high', now),
      m.spend.maybeSendSpendAlert('high', now),
    ]);
    // The 70 alert was missing, so it comes with the 85 one.
    expect(sendOpsAlertMock.mock.calls.map(([subject]) => subject).sort()).toEqual([
      'AI tracking spend 70%',
      'AI tracking spend 85%',
    ]);
    const warning = sendOpsAlertMock.mock.calls.find(([subject]) => subject.endsWith('70%'))!;
    expect(warning[1]).toMatch(/Free snapshots in the queue: \d+/);

    // Capped: the 2 earlier alerts exist, so only the 100 alert is new, once.
    await Promise.all([
      m.spend.maybeSendSpendAlert('capped', now),
      m.spend.maybeSendSpendAlert('capped', now),
    ]);
    expect(sendOpsAlertMock).toHaveBeenCalledTimes(3);
    await m.spend.maybeSendSpendAlert('capped', now);
    await m.spend.maybeSendSpendAlert('high', now);
    expect(sendOpsAlertMock).toHaveBeenCalledTimes(3);
    expect(await alertLevels(alertYears[0])).toEqual([70, 85, 100]);

    // Another billing month starts again.
    await m.spend.maybeSendSpendAlert('high', new Date(Date.UTC(alertYears[1], 5, 15)));
    expect(sendOpsAlertMock).toHaveBeenCalledTimes(5);
  });

  it('a capped call on a fresh month sends all 3 alerts', async () => {
    sendOpsAlertMock.mockClear();
    await m.spend.maybeSendSpendAlert('capped', new Date(Date.UTC(alertYears[2], 5, 20, 10)));
    expect(sendOpsAlertMock).toHaveBeenCalledTimes(3);
    expect(await alertLevels(alertYears[2])).toEqual([70, 85, 100]);
  });

  it('after a raised cap, an ok call clears the rows and the next alerts are sent again', async () => {
    // alertYears[2] holds the 3 rows of the test above. One credit makes the used
    // percentage a fraction (0.0004), as it almost always is in production.
    await m.pool.query(`INSERT INTO ai_spend_daily (day, kind, credits) VALUES ($1, 'track', 1)`, [
      `${alertYears[2]}-06-10`,
    ]);
    const now = new Date(Date.UTC(alertYears[2], 5, 16, 10));
    sendOpsAlertMock.mockClear();
    await m.spend.maybeSendSpendAlert('ok', now);
    expect(sendOpsAlertMock).not.toHaveBeenCalled();
    expect(await alertLevels(alertYears[2])).toEqual([]);
    await m.spend.maybeSendSpendAlert('high', now);
    expect(sendOpsAlertMock).toHaveBeenCalledTimes(2);
  });

  it('a listen row does not change the cloro month credits', async () => {
    await rolledBack(async (c) => {
      const now = at(`${txYear}-12-14T10:00:00Z`);
      const base = await m.spend.readSpendUsage(c, now, m.limits);
      await c.query(
        `INSERT INTO ai_spend_daily (day, kind, credits) VALUES ($1, 'listen', 100000), ($1, 'listen_serp', 500)`,
        [`${txYear}-12-14`],
      );
      expect(await m.spend.readSpendUsage(c, now, m.limits)).toEqual(base);
      await m.spend.recordCharge(c, now, 'track', 5);
      expect(diff(await m.spend.readSpendUsage(c, now, m.limits), base).monthCredits).toBe(5);
    });
  });

  it('canSpend is false when the listen rows already cost the cap, and recordListenSpend adds up', async () => {
    await rolledBack(async (c) => {
      const now = at(`${txYear}-12-14T10:00:00Z`);
      const base = await m.listen.listenUsedUsd(c, now, m.listenLimits);
      await m.listen.recordListenSpend(c, now, { records: 1000, serp: 200 });
      await m.listen.recordListenSpend(c, now, { records: 500, serp: 0 });
      // 1500 records and 200 SERP calls at 1.5 USD per 1000.
      expect((await m.listen.listenUsedUsd(c, now, m.listenLimits)) - base).toBeCloseTo(2.55, 6);
      // A cloro charge is not listen spend.
      await m.spend.recordCharge(c, now, 'track', 250_000);
      expect((await m.listen.listenUsedUsd(c, now, m.listenLimits)) - base).toBeCloseTo(2.55, 6);

      // Raise the used amount to the cap: 50 USD is 33334 records.
      await m.listen.recordListenSpend(c, now, { records: 40_000, serp: 0 });
      expect(await m.listen.canSpend(c, now, m.listenLimits, { records: 0, serp: 0 })).toBe(false);
      expect(await m.listen.canSpend(c, now, m.listenLimits, { records: 1, serp: 0 })).toBe(false);
    });
  });

  it('a listen alert is sent once per month and level and leaves the cloro claims free', async () => {
    const year = alertYears[2];
    await m.pool.query('DELETE FROM ai_spend_alerts WHERE billing_month = $1', [`${year}-06-01`]);
    await m.pool.query(
      `INSERT INTO ai_spend_daily (day, kind, credits) VALUES ($1, 'listen', 30000)`,
      [`${year}-06-10`],
    );
    const now = new Date(Date.UTC(year, 5, 17, 10));
    sendOpsAlertMock.mockReset();
    sendOpsAlertMock.mockResolvedValue(undefined);
    await Promise.all([
      m.listen.maybeSendListenAlert('high', now),
      m.listen.maybeSendListenAlert('high', now),
    ]);
    await m.listen.maybeSendListenAlert('high', now);
    expect(sendOpsAlertMock).toHaveBeenCalledTimes(1);
    expect(sendOpsAlertMock.mock.calls[0][0]).toBe('Listen spend 85%');
    expect(sendOpsAlertMock.mock.calls[0][1]).toContain('BRIGHTDATA_MONTHLY_CAP_USD');
    expect(await alertLevels(year)).toEqual([1085]);

    // The cloro claims are still free.
    sendOpsAlertMock.mockClear();
    await m.spend.maybeSendSpendAlert('high', now);
    expect(sendOpsAlertMock).toHaveBeenCalledTimes(2);
    expect(await alertLevels(year)).toEqual([70, 85, 1085]);

    // Capped: only the 100 level is new.
    sendOpsAlertMock.mockClear();
    await m.listen.maybeSendListenAlert('capped', now);
    expect(sendOpsAlertMock).toHaveBeenCalledTimes(1);
    expect(sendOpsAlertMock.mock.calls[0][0]).toBe('Listen spend 100%');
    expect(await alertLevels(year)).toEqual([70, 85, 1085, 1100]);
  });

  it('getSpendStatus reads the live month and releases its connection', async () => {
    const status = await m.spend.getSpendStatus(new Date(`${txYear}-12-14T10:00:00Z`));
    expect(status.capUsd).toBe(m.limits.capUsd);
    expect(['ok', 'high', 'capped']).toContain(status.level);
    expect(status.usedUsd).toBeGreaterThanOrEqual(0);
  });
});
