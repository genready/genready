import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, randomInt } from 'node:crypto';

/**
 * The SQL of the AI tracking spend guard that the mocked suites cannot prove:
 * the month sums by completed_at and the one-alert-per-month insert. Runs only
 * with WP_DB_TESTS=1 against the e2e test database in ~/.genready-e2e-db.
 * Never prints the URL. The sums are global over the table, so the tests read
 * a baseline first and assert the difference, in a billing period (year 2099)
 * that no real data is in. Every row carries the run ID and goes in afterAll.
 */
const RUN = process.env.WP_DB_TESTS === '1';
const TIMEOUT_MS = 60_000;
const run = randomBytes(4).toString('hex');
const email = (n: string) => `ai-spend-db-${run}-${n}@example.com`;
/** Billing months of the alert tests: far in the future, random per run. */
const alertYears = [randomInt(4000, 4400), randomInt(4400, 4800), randomInt(4800, 5200)];

const sendOpsAlertMock = vi.hoisted(() => vi.fn());
vi.mock('../services/opsAlert', () => ({ sendOpsAlert: sendOpsAlertMock }));

describe.skipIf(!RUN)('ai tracking spend on a real database', { timeout: TIMEOUT_MS }, () => {
  let m: {
    db: (typeof import('../db'))['db'];
    pool: (typeof import('../db'))['pool'];
    sql: (typeof import('drizzle-orm'))['sql'];
    spend: typeof import('../services/aiTracking/spend');
    limits: import('../services/aiTracking/config').SpendLimits;
  };

  beforeAll(async () => {
    const testUrl = readFileSync(join(homedir(), '.genready-e2e-db'), 'utf8').trim();
    if (!testUrl || process.env.DATABASE_URL !== testUrl) {
      throw new Error('Refusing to run: DATABASE_URL is not the e2e test database.');
    }
    const dbModule = await import('../db');
    const config = await import('../services/aiTracking/config');
    m = {
      db: dbModule.db,
      pool: dbModule.pool,
      sql: (await import('drizzle-orm')).sql,
      spend: await import('../services/aiTracking/spend'),
      limits: config.spendLimits({}),
    };
  }, TIMEOUT_MS);

  afterAll(async () => {
    if (!m) return;
    const { sql } = m;
    // Domains, prompts, runs and snapshots cascade with the user.
    await m.db.execute(sql`DELETE FROM users WHERE email LIKE ${`ai-spend-db-${run}-%`}`);
    for (const year of alertYears) {
      await m.db.execute(sql`DELETE FROM ai_spend_alerts WHERE billing_month = ${`${year}-06-01`}`);
    }
    await m.pool.end();
  }, TIMEOUT_MS);

  const one = async (query: ReturnType<typeof m.sql>) =>
    (await m.db.execute(query)).rows[0] as { id: string };

  const user = async (n: string) =>
    (await one(m.sql`INSERT INTO users (email, name) VALUES (${email(n)}, ${n}) RETURNING id`)).id;

  const domainWithPrompt = async (userId: string, kind = 'track') => {
    const hostname = `ai-spend-db-${run}-${kind}.example.com`;
    const domain = await one(m.sql`
      INSERT INTO domains (user_id, hostname, verification_token)
      VALUES (${userId}, ${hostname}, ${randomBytes(8).toString('hex')})
      RETURNING id`);
    const prompt = await one(m.sql`
      INSERT INTO ai_tracking_prompts (domain_id, text, search_query, "group", source, kind)
      VALUES (${domain.id}, 'p', 'p', 'topic', 'user', ${kind}) RETURNING id`);
    return { domainId: domain.id, promptId: prompt.id };
  };

  const insertRun = async (
    ids: { domainId: string; promptId: string },
    o: {
      engine: string;
      kind?: string;
      status: string;
      charged?: number;
      reserved?: number;
      runDate?: string;
      submittedAt?: string | null;
      completedAt?: string | null;
    },
  ) =>
    (
      await one(m.sql`
        INSERT INTO ai_tracking_runs
          (domain_id, prompt_id, engine, kind, run_date, status, credits_charged, credits_reserved,
           submitted_at, completed_at)
        VALUES (${ids.domainId}, ${ids.promptId}, ${o.engine}, ${o.kind ?? 'track'}, ${o.runDate ?? '2099-12-10'},
                ${o.status}, ${o.charged ?? 0}, ${o.reserved ?? 0},
                ${o.submittedAt ?? null}, ${o.completedAt ?? null})
        RETURNING id`)
    ).id;

  const readUsage = async (now: Date, exclude: string[] = []) => {
    const client = await m.pool.connect();
    try {
      return await m.spend.readSpendUsage(client, now, m.limits, exclude);
    } finally {
      client.release();
    }
  };

  it('a run reserved in November and completed in December counts in December only', async () => {
    const december = new Date('2099-12-14T10:00:00Z');
    const base = await readUsage(december);
    const owner = await user('months');
    const ids = await domainWithPrompt(owner);
    const snapIds = await domainWithPrompt(owner, 'snapshot');
    const exclude: string[] = [];

    // Reserved in November, completed in December: 5 credits in December.
    await insertRun(ids, {
      engine: 'chatgpt',
      status: 'done',
      charged: 5,
      reserved: 5,
      submittedAt: '2099-11-29T23:00:00Z',
      completedAt: '2099-12-02T01:00:00Z',
    });
    // Completed in November: not in December.
    await insertRun(ids, {
      engine: 'aioverview',
      status: 'done',
      charged: 7,
      submittedAt: '2099-11-20T00:00:00Z',
      completedAt: '2099-11-30T23:59:59Z',
    });
    // A final failure has completed_at and counts, whatever the status.
    await insertRun(ids, {
      engine: 'aimode',
      status: 'failed',
      charged: 4,
      completedAt: '2099-12-05T00:00:00Z',
    });
    // Credits charged on a row that waits for its retry are not invisible.
    await insertRun(ids, { engine: 'gemini', status: 'pending', charged: 4 });
    // A submitted row counts its reservation and the credits it already paid.
    await insertRun(ids, {
      engine: 'chatgpt',
      runDate: '2099-12-11',
      status: 'submitted',
      charged: 5,
      reserved: 5,
      submittedAt: '2099-12-10T00:00:00Z',
    });
    // A reclaimed row: its reservation is left out when its id is excluded.
    exclude.push(
      await insertRun(ids, {
        engine: 'aimode',
        runDate: '2099-12-12',
        status: 'submitted',
        reserved: 4,
        submittedAt: '2099-12-10T00:00:00Z',
      }),
    );
    // A snapshot row counts in both sums.
    await insertRun(snapIds, {
      engine: 'chatgpt',
      kind: 'snapshot',
      status: 'done',
      charged: 5,
      completedAt: '2099-12-12T00:00:00Z',
    });

    const withAll = await readUsage(december);
    // 5 + 4 + 4 + (5 + 5) + 4 (reserved of the reclaimed row) + 5 (snapshot)
    expect(withAll.monthCredits - base.monthCredits).toBe(32);
    expect(withAll.snapshotMonthCredits - base.snapshotMonthCredits).toBe(5);

    const withExclusion = await readUsage(december, exclude);
    expect(withExclusion.monthCredits - base.monthCredits).toBe(28);
    expect(withExclusion.snapshotMonthCredits - base.snapshotMonthCredits).toBe(5);

    // Many ids in one list still work as one uuid[] parameter.
    const many = await readUsage(december, [
      ...exclude,
      ...Array.from({ length: 50 }, () => crypto.randomUUID()),
    ]);
    expect(many.monthCredits).toBe(withExclusion.monthCredits);
  });

  it('counts the snapshots of today, without reused and without queued ones', async () => {
    const day = new Date('2099-12-14T10:00:00Z');
    const base = await readUsage(day);
    const owner = await user('snap-owner');
    const ids = await domainWithPrompt(owner, 'snapshot');
    const rows: [string, string, string | null, string][] = [
      ['s1', 'done', null, '2099-12-14T00:00:01Z'], // counts
      ['s2', 'running', null, '2099-12-14T23:59:59Z'], // counts
      ['s3', 'done', owner, '2099-12-14T12:00:00Z'], // reused: no
      ['s4', 'queued', null, '2099-12-14T12:00:00Z'], // queued: no
      ['s5', 'done', null, '2099-12-13T23:59:59Z'], // yesterday: no
      ['s6', 'done', null, '2099-12-15T00:00:00Z'], // tomorrow: no
    ];
    for (const [n, status, reusedFrom, requestedAt] of rows) {
      const id = await user(n);
      await m.db.execute(m.sql`
        INSERT INTO ai_snapshots (user_id, domain_id, hostname, status, reused_from_user_id, requested_at)
        VALUES (${id}, ${ids.domainId}, ${`ai-spend-db-${run}.example.com`}, ${status}, ${reusedFrom}, ${requestedAt})`);
    }
    const after = await readUsage(day);
    expect(after.snapshotsToday - base.snapshotsToday).toBe(2);
  });

  it('a spend alert is sent once per billing month and level, also with 2 concurrent callers', async () => {
    const now = new Date(Date.UTC(alertYears[0], 5, 15, 10));
    sendOpsAlertMock.mockReset();
    sendOpsAlertMock.mockResolvedValue(undefined);

    await Promise.all([
      m.spend.maybeSendSpendAlert('high', now),
      m.spend.maybeSendSpendAlert('high', now),
    ]);
    expect(sendOpsAlertMock).toHaveBeenCalledTimes(1);
    expect(sendOpsAlertMock.mock.calls[0][1]).toMatch(
      /Raise CLORO_MONTHLY_CAP_USD in \.env to continue\.$/,
    );

    // Capped: the 85 alert exists, so only the 100 alert is new, once.
    await Promise.all([
      m.spend.maybeSendSpendAlert('capped', now),
      m.spend.maybeSendSpendAlert('capped', now),
    ]);
    expect(sendOpsAlertMock).toHaveBeenCalledTimes(2);
    await m.spend.maybeSendSpendAlert('capped', now);
    await m.spend.maybeSendSpendAlert('high', now);
    expect(sendOpsAlertMock).toHaveBeenCalledTimes(2);

    const { rows } = await m.db.execute(
      m.sql`SELECT level FROM ai_spend_alerts WHERE billing_month = ${`${alertYears[0]}-06-01`} ORDER BY level`,
    );
    expect(rows.map((r) => (r as { level: number }).level)).toEqual([85, 100]);

    // Another billing month starts again.
    await m.spend.maybeSendSpendAlert('high', new Date(Date.UTC(alertYears[1], 5, 15)));
    expect(sendOpsAlertMock).toHaveBeenCalledTimes(3);
  });

  it('a capped call on a fresh month sends the 85 and the 100 alert', async () => {
    const now = new Date(Date.UTC(alertYears[2], 5, 20, 10));
    sendOpsAlertMock.mockClear();
    await m.spend.maybeSendSpendAlert('capped', now);
    expect(sendOpsAlertMock).toHaveBeenCalledTimes(2);
    const { rows } = await m.db.execute(
      m.sql`SELECT level FROM ai_spend_alerts WHERE billing_month = ${`${alertYears[2]}-06-01`} ORDER BY level`,
    );
    expect(rows.map((r) => (r as { level: number }).level)).toEqual([85, 100]);
  });

  it('getSpendStatus reads the live month and releases its connection', async () => {
    const status = await m.spend.getSpendStatus(new Date('2099-12-14T10:00:00Z'));
    expect(status.capUsd).toBe(m.limits.capUsd);
    expect(['ok', 'high', 'capped']).toContain(status.level);
    expect(status.usedUsd).toBeGreaterThanOrEqual(0);
  });
});
