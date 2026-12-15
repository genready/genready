import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { AiTrackingDb, DB_TESTS, OPEN_TIMEOUT_MS } from './helpers/aiTrackingDb';

/**
 * The SQL of the run queue that the mocked suite cannot prove: SKIP LOCKED,
 * leases, the skip rules and the planner. See helpers/aiTrackingDb.ts for the
 * guard and the lock.
 *
 * Isolation: the tests use a `now` in 2001, so no foreign run is too old, no
 * foreign lease is over and no foreign profile is due. Own pending rows are
 * snapshot rows created in 2000 where the order matters: they come first in
 * every claim. Foreign rows that a claim takes are released at once. The spend
 * limits are huge, so foreign reservations never cap a claim.
 */
const spendAlert = vi.hoisted(() => vi.fn());
vi.mock('../services/aiTracking/spend', async (original) => ({
  ...(await original<typeof import('../services/aiTracking/spend')>()),
  maybeSendSpendAlert: spendAlert,
}));

const NOW = new Date('2001-03-05T10:00:00Z'); // a Monday
const TODAY = '2001-03-05';
const MINUTE_MS = 60_000;
const LIMITS = {
  capUsd: 1_000_000,
  usdPer1k: 0.4,
  billingDay: 1,
  snapshotDailyCap: 1_000,
  snapshotMonthlyCapUsd: 1_000_000,
};
const ENGINES = ['chatgpt', 'aioverview', 'aimode', 'gemini'];

describe.skipIf(!DB_TESTS)('ai tracking queue on a real database', { timeout: 60_000 }, () => {
  const t = new AiTrackingDb('ai-queue-db');
  let queue: typeof import('../services/aiTracking/queue');

  beforeAll(async () => {
    await t.open();
    queue = await import('../services/aiTracking/queue');
  }, OPEN_TIMEOUT_MS);
  afterEach(() => t.settleRuns());
  afterAll(() => t.close(), 60_000);
  beforeEach(() => void spendAlert.mockReset().mockResolvedValue(undefined));

  /** Claims, and gives back at once what belongs to another test file. */
  const claim = async (own: readonly string[], limit = 100, now = NOW, limits = LIMITS) => {
    const { runs, level } = await queue.claimRuns(now, limit, limits);
    const mine = new Set(own);
    await queue.releaseRuns(runs.filter((r) => !mine.has(r.runId)).map((r) => r.runId));
    return { runs: runs.filter((r) => mine.has(r.runId)), level };
  };
  const ids = (runs: readonly { runId: string }[]) => runs.map((r) => r.runId).sort();

  it('two concurrent claimers never get the same row', async () => {
    const site = await t.site('race');
    const own: string[] = [];
    for (let i = 0; i < 10; i++) {
      const promptId = await t.prompt(site.domainId, 'snapshot');
      own.push(
        ...(await Promise.all(
          ENGINES.map((engine) => t.run(site.domainId, { promptId, engine, kind: 'snapshot' })),
        )),
      );
    }
    const [a, b] = await Promise.all([claim(own, 30), claim(own, 30)]);
    expect([a.runs.length, b.runs.length].sort()).toEqual([10, 30]);
    expect(ids([...a.runs, ...b.runs])).toEqual([...own].sort());
    expect(spendAlert).toHaveBeenCalledTimes(2);

    const first = a.runs[0];
    const row = await t.row(first.runId);
    expect(row).toMatchObject({ status: 'submitted', vendor_task_id: null, submitted_at: null });
    expect(row.lease_until).toEqual(new Date(NOW.getTime() + 5 * MINUTE_MS));
    expect(row.credits_reserved).toBe(['chatgpt', 'aioverview'].includes(first.engine) ? 5 : 4);
    expect(row.idempotency_key).toBe(`${first.runId}:0`);
    expect(first).toEqual({
      runId: first.runId,
      domainId: site.domainId,
      engine: row.engine,
      kind: 'snapshot',
      attempts: 0,
      idempotencyKey: `${first.runId}:0`,
      promptText: 'the prompt',
      searchQuery: 'the query',
      country: 'BG',
      language: 'bg',
    });
    // Nothing is left to claim while the leases run.
    expect((await claim(own)).runs).toEqual([]);
  });

  it('a second createRunsForDay for the same day inserts nothing', async () => {
    const site = await t.site('create');
    await t.prompt(site.domainId);
    await t.prompt(site.domainId);
    await t.prompt(site.domainId, 'track', true); // retired
    await t.prompt(site.domainId, 'snapshot'); // another kind
    const both = await Promise.all([
      queue.createRunsForDay(site.domainId, TODAY, 'track'),
      queue.createRunsForDay(site.domainId, TODAY, 'track'),
    ]);
    expect(both[0] + both[1]).toBe(8);
    expect(await queue.createRunsForDay(site.domainId, TODAY, 'track')).toBe(0);
    const { rows } = await t.pool.query(
      `SELECT engine, kind, status, run_date::text AS day FROM ai_tracking_runs WHERE domain_id = $1`,
      [site.domainId],
    );
    expect(rows).toHaveLength(8);
    expect(new Set(rows.map((r) => r.engine))).toEqual(new Set(ENGINES));
    expect(rows.every((r) => r.kind === 'track' && r.status === 'pending')).toBe(true);
    expect(rows.every((r) => r.day === TODAY)).toBe(true);
    expect(await queue.createRunsForDay(site.domainId, '2001-03-07', 'track')).toBe(8);
  });

  it('pending rows of a retired prompt, an archived domain or a downgraded owner are skipped', async () => {
    const good = await t.site('good');
    const archived = await t.site('archived', { archived: true });
    const free = await t.site('free', { plan: 'free' });
    const unverified = await t.site('unverified', { plan: 'free', verified: false });
    const bare = await t.site('bare', { profile: false });
    const run = (domainId: string, o = {}) => t.run(domainId, { runDate: TODAY, ...o });
    const snapshot = { kind: 'snapshot', runDate: '1999-01-01' };
    const dead = {
      retired: await run(good.domainId, { promptId: await t.prompt(good.domainId, 'track', true) }),
      archived: await run(archived.domainId),
      archivedSnapshot: await run(archived.domainId, snapshot),
      free: await run(free.domainId),
      unverified: await run(unverified.domainId),
      noProfile: await run(bare.domainId),
      old: await run(good.domainId, { runDate: '2001-03-03' }),
      deadLease: await run(archived.domainId, {
        status: 'submitted',
        reserved: 5,
        leaseUntil: new Date(NOW.getTime() - 1),
      }),
    };
    const alive = {
      today: await run(good.domainId),
      yesterday: await run(good.domainId, { runDate: '2001-03-04' }),
      oldSnapshot: await run(good.domainId, snapshot),
      // A free snapshot needs neither the feature nor a verified domain.
      freeSnapshot: await run(free.domainId, snapshot),
      unverifiedSnapshot: await run(unverified.domainId, snapshot),
    };
    const own = [...Object.values(dead), ...Object.values(alive)];
    expect(ids((await claim(own, 500)).runs)).toEqual(Object.values(alive).sort());
    for (const [name, id] of Object.entries(dead)) {
      const row = await t.row(id);
      expect([name, row.status], name).toEqual([name, 'skipped']);
      expect(row.completed_at, name).toEqual(NOW);
      expect(row.credits_reserved, name).toBe(0);
    }
  });

  it('an expired lease without a task id is claimed again with the same idempotency key', async () => {
    const site = await t.site('lease');
    const own = [await t.run(site.domainId, { kind: 'snapshot', attempts: 1 })];
    const [first] = (await claim(own)).runs;
    expect(first.idempotencyKey).toBe(`${own[0]}:1`);

    const inLease = new Date(NOW.getTime() + 5 * MINUTE_MS - 1);
    expect((await claim(own, 100, inLease)).runs).toEqual([]);
    const afterLease = new Date(NOW.getTime() + 6 * MINUTE_MS);
    const [again] = (await claim(own, 100, afterLease)).runs;
    expect(again).toEqual(first);

    // With a task id the run waits for its answer: no lease brings it back.
    await queue.markSubmitted(own[0], 'task-1');
    const muchLater = new Date(NOW.getTime() + 60 * MINUTE_MS);
    expect((await claim(own, 100, muchLater)).runs).toEqual([]);
  });

  it('leaves snapshot rows pending when the snapshot budget has no room', async () => {
    const site = await t.site('budget');
    const own = [
      await t.run(site.domainId, { kind: 'snapshot' }),
      await t.run(site.domainId, { runDate: TODAY }),
    ];
    const noSnapshots = { ...LIMITS, snapshotMonthlyCapUsd: 0.000_4 }; // 1 credit
    // The limit only has to hold the track row: created in 2000, so it is the first one.
    expect(ids((await claim(own, 1, NOW, noSnapshots)).runs)).toEqual([own[1]]);
    expect((await t.row(own[0])).status).toBe('pending');
  });

  it('markSubmitted and releaseRuns act only on a claimed run without a task id', async () => {
    const site = await t.site('state');
    const claimed = { status: 'submitted', reserved: 5, leaseUntil: new Date(), attempts: 1 };
    const [open, marked, done] = [
      await t.run(site.domainId, { ...claimed, kind: 'snapshot' }),
      await t.run(site.domainId, { ...claimed, kind: 'snapshot' }),
      await t.run(site.domainId, { status: 'done' }),
    ];
    await queue.markSubmitted(marked, 'task-a');
    await queue.markSubmitted(marked, 'task-b');
    await queue.markSubmitted(done, 'task-c');
    expect((await t.row(marked)).vendor_task_id).toBe('task-a');
    expect((await t.row(marked)).submitted_at).not.toBeNull();
    expect((await t.row(done)).vendor_task_id).toBeNull();

    await queue.releaseRuns([open, marked, done, randomUUID()]);
    expect(await t.row(open)).toMatchObject({
      status: 'pending',
      attempts: 1,
      lease_until: null,
      credits_reserved: 0,
    });
    expect(await t.row(marked)).toMatchObject({ status: 'submitted', credits_reserved: 5 });
    expect((await t.row(done)).status).toBe('done');
  });

  it('listPollable returns submitted runs after 30 seconds, oldest first', async () => {
    const site = await t.site('poll');
    const at = (seconds: number) => new Date(NOW.getTime() - seconds * 1_000);
    const second = await t.submittedRun(site.domainId, { submittedAt: at(31), taskId: 'b' });
    const first = await t.submittedRun(site.domainId, { submittedAt: at(90), taskId: 'a' });
    await t.submittedRun(site.domainId, { submittedAt: at(29) });
    await t.run(site.domainId, { status: 'submitted', submittedAt: at(90) }); // no task id
    const own = (await queue.listPollable(NOW, 500)).filter((r) => r.domainId === site.domainId);
    const common = { domainId: site.domainId, runDate: '2001-01-01', kind: 'track' };
    expect(own).toEqual([
      { runId: first, taskId: 'a', ...common },
      { runId: second, taskId: 'b', ...common },
    ]);
    expect(await queue.listPollable(NOW, 1)).toHaveLength(1);
  });

  it('expireStale fails rows submitted more than 20 hours ago', async () => {
    const site = await t.site('stale');
    const at = (hours: number) => new Date(NOW.getTime() - hours * 60 * MINUTE_MS);
    const stale = await t.submittedRun(site.domainId, { submittedAt: at(20.01) });
    const fresh = await t.submittedRun(site.domainId, { submittedAt: at(19.99) });
    const done = await t.submittedRun(site.domainId, { submittedAt: at(30), status: 'done' });
    expect(await queue.expireStale(NOW)).toBeGreaterThanOrEqual(1);
    expect(await t.row(stale)).toMatchObject({
      status: 'failed',
      error: 'expired',
      credits_reserved: 0,
      completed_at: NOW,
    });
    expect(await t.row(fresh)).toMatchObject({ status: 'submitted', credits_reserved: 5 });
    expect((await t.row(done)).status).toBe('done');
  });

  it('planDueRuns plans due profiles once, also with 2 concurrent callers', async () => {
    const active = { profileStatus: 'active', nextRunDate: TODAY };
    const sites = {
      due: await t.site('p-due', active),
      slotLater: await t.site('p-slot', { ...active, slotMinute: 601 }),
      missed: await t.site('p-missed', { ...active, nextRunDate: '2001-03-02' }),
      fresh: await t.site('p-new', { ...active, nextRunDate: null, schedule: 'tts' }),
      broken: await t.site('p-broken', { ...active, schedule: 'bad' }),
      draft: await t.site('p-draft', { ...active, profileStatus: 'draft' }),
      free: await t.site('p-free', { ...active, plan: 'free' }),
      unverified: await t.site('p-unverified', { ...active, verified: false }),
      archived: await t.site('p-archived', { ...active, archived: true }),
    };
    await Promise.all(Object.values(sites).map((s) => t.prompt(s.domainId)));
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const counts = await Promise.all([queue.planDueRuns(NOW), queue.planDueRuns(NOW)]);
    log.mockRestore();
    expect(counts[0] + counts[1]).toBeGreaterThanOrEqual(4);

    const plan = async (s: { domainId: string }) =>
      (
        await t.pool.query(
          `SELECT p.next_run_date::text AS next, p.last_error,
                  (SELECT COUNT(*)::int FROM ai_tracking_runs r WHERE r.domain_id = p.domain_id) AS runs
           FROM ai_tracking_profiles p WHERE p.domain_id = $1`,
          [s.domainId],
        )
      ).rows[0];
    const ok = { last_error: null };
    expect(await plan(sites.due)).toEqual({ ...ok, next: '2001-03-07', runs: 4 });
    expect(await plan(sites.slotLater)).toEqual({ ...ok, next: TODAY, runs: 0 });
    // Missed on Friday: planned for today (Monday). The next call makes the runs.
    expect((await plan(sites.missed)).next).toMatch(/^2001-03-0[57]$/);
    expect(await plan(sites.fresh)).toEqual({ ...ok, next: '2001-03-06', runs: 0 });
    expect((await plan(sites.broken)).last_error).toBe('plan failed: TypeError');
    for (const s of [sites.draft, sites.free, sites.unverified, sites.archived]) {
      expect(await plan(s)).toEqual({ ...ok, next: TODAY, runs: 0 });
    }
  });
});
