import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { randomInt } from 'node:crypto';
import { AiTrackingDb, DB_TESTS, OPEN_TIMEOUT_MS, type Site } from './helpers/aiTrackingDb';

/**
 * The SQL of the free snapshot that the mocked suite cannot prove: the start in
 * one transaction, 2 workers on one row, the budget, the reuse and an existing
 * profile. See helpers/aiTrackingDb.ts for the guard and the lock. The LLM is
 * faked, so nothing goes to OpenRouter or cloro.
 *
 * Isolation: `now` is in a random far-future year, after the years of the spend
 * db tests, so the ledger rows of that month are only ours. Our waiting rows
 * are from 2000, so they come before the rows of any other run.
 */
const llm = vi.hoisted(() => ({ complete: vi.fn() }));
vi.mock('../services/aiTracking/llm', async (original) => ({
  ...(await original<typeof import('../services/aiTracking/llm')>()),
  createTrackingLlm: () => llm,
}));
const mails = vi.hoisted(() => vi.fn());
vi.mock('../auth', async (original) => ({
  ...(await original<typeof import('../auth')>()),
  sendTransactionalEmail: mails,
}));
const google = vi.hoisted(() => vi.fn());
vi.mock('../services/searchConsole/liveData', async (original) => ({
  ...(await original<typeof import('../services/searchConsole/liveData')>()),
  loadTarget: google,
}));

const YEAR = randomInt(6000, 9000);
const NOW = new Date(`${YEAR}-03-05T10:00:00Z`);
const TODAY = `${YEAR}-03-05`;
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);
const ANSWER = JSON.stringify({
  brandNames: ['Acme Beans'],
  language: 'en',
  prompts: Array.from({ length: 5 }, (_, i) => ({
    text: `question ${i}`,
    searchQuery: `query ${i}`,
    group: 'topic',
    fromSearchConsole: true,
  })),
});

describe.skipIf(!DB_TESTS)('ai snapshots on a real database', { timeout: 60_000 }, () => {
  const t = new AiTrackingDb('ai-snapshot-db');
  let snapshot: typeof import('../services/aiTracking/snapshot');
  let processing: typeof import('../services/aiTracking/snapshotProcess');
  let spend: typeof import('../services/aiTracking/spend');
  let limitsOf: typeof import('../services/aiTracking/config').spendLimits;
  let userIds: string[] = [];

  beforeAll(async () => {
    await t.open();
    snapshot = await import('../services/aiTracking/snapshot');
    processing = await import('../services/aiTracking/snapshotProcess');
    spend = await import('../services/aiTracking/spend');
    limitsOf = (await import('../services/aiTracking/config')).spendLimits;
  }, OPEN_TIMEOUT_MS);
  const clearLedger = () =>
    t.pool.query('DELETE FROM ai_spend_daily WHERE day >= $1 AND day < $2', [
      `${YEAR}-01-01`,
      `${YEAR + 1}-01-01`,
    ]);
  beforeEach(() => {
    processing.resetSnapshotState();
    google.mockReset();
    mails.mockReset().mockResolvedValue(undefined);
    llm.complete.mockReset().mockResolvedValue(ANSWER);
    vi.stubEnv('CLORO_MONTHLY_CAP_USD', '1000000');
    vi.stubEnv('CLORO_USD_PER_1K_CREDITS', '0.4');
    vi.stubEnv('AI_SNAPSHOT_MONTHLY_CAP_USD', '1000000');
    vi.stubEnv('AI_SNAPSHOT_DAILY_CAP', '25');
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await t.settleRuns();
    await t.pool.query('DELETE FROM ai_snapshots WHERE user_id = ANY($1::uuid[])', [userIds]);
    await clearLedger();
    userIds = [];
  });
  afterAll(() => t.close(), 60_000);

  const free = async (name: string, o: Parameters<AiTrackingDb['site']>[1] = {}) => {
    const site = await t.site(name, { plan: 'free', profile: false, verified: false, ...o });
    userIds = [...userIds, site.userId];
    return site;
  };
  /** Another free account with the same hostname. */
  const sameHost = async (name: string, site: Site): Promise<Site> => {
    const other = await free(name);
    await t.pool.query('UPDATE domains SET hostname = $2 WHERE id = $1', [
      other.domainId,
      site.hostname,
    ]);
    return { ...other, hostname: site.hostname };
  };
  const report = (site: Site, status = 'complete', text: string | null = 'We sell beans.') =>
    t.pool.query(
      `INSERT INTO analysis_reports (user_id, url, status, markdown_content)
       VALUES ($1, $2, $3, $4)`,
      [site.userId, `https://www.${site.hostname}/about`, status, text],
    );
  /** A waiting row of an account that has a page report, older with a lower `order`. */
  const enqueue = async (site: Site, order = 0) => {
    await report(site);
    await insert(site, { order });
  };
  const insert = (
    site: Site,
    o: { status?: string; order?: number; completedAt?: Date; from?: string } = {},
  ) =>
    t.pool.query(
      `INSERT INTO ai_snapshots
         (user_id, domain_id, hostname, status, requested_at, completed_at, reused_from_user_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        site.userId,
        site.domainId,
        site.hostname,
        o.status ?? 'queued',
        new Date(Date.UTC(2000, 0, 1, 0, o.order ?? 0)),
        o.completedAt ?? null,
        o.from ?? null,
      ],
    );
  const rowOf = async (site: Site) =>
    (await t.pool.query('SELECT * FROM ai_snapshots WHERE user_id = $1', [site.userId])).rows[0] as
      Record<string, any> | undefined;
  const statusOf = async (site: Site) => (await rowOf(site))?.status as string | undefined;
  const runsOf = async (site: Site) =>
    (
      await t.pool.query(
        'SELECT *, run_date::text AS run_date FROM ai_tracking_runs WHERE domain_id = $1',
        [site.domainId],
      )
    ).rows as Record<string, any>[];
  const profileOf = async (site: Site) =>
    (await t.pool.query('SELECT * FROM ai_tracking_profiles WHERE domain_id = $1', [site.domainId]))
      .rows[0] as Record<string, any> | undefined;
  const startedToday = async () =>
    (
      await t.pool.query(
        `SELECT COALESCE(SUM(snapshots_started), 0)::int AS n FROM ai_spend_daily
         WHERE day = $1 AND kind = 'snapshot'`,
        [TODAY],
      )
    ).rows[0].n as number;
  const request = (site: Site, now = NOW) =>
    snapshot.requestSnapshot(site.userId, site.domainId, now);
  const view = (site: Site) => snapshot.getSnapshotView(site.userId, site.domainId);
  /** A complete page report of `userId`, or of nobody. */
  const reportOf = async (userId: string | null, hostname: string, text = 'We sell tea.') =>
    (
      await t.pool.query(
        `INSERT INTO analysis_reports (user_id, url, status, markdown_content)
         VALUES ($1, $2, 'complete', $3) RETURNING id`,
        [userId, `https://www.${hostname}/visitor`, text],
      )
    ).rows[0].id as string;
  const endRuns = (site: Site, done: number, mentioned: number) =>
    t.pool.query(
      `UPDATE ai_tracking_runs r
       SET status = CASE WHEN n.i <= $2 THEN 'done' ELSE 'failed' END, mentioned = n.i <= $3,
           empty_answer = FALSE, aio_present = CASE WHEN r.engine = 'aioverview' THEN TRUE END
       FROM (SELECT id, row_number() OVER (ORDER BY id) AS i FROM ai_tracking_runs
             WHERE domain_id = $1) n
       WHERE r.id = n.id`,
      [site.domainId, done, mentioned],
    );

  it('starts from the report of a visitor, which keeps no owner', async () => {
    const site = await free('visitor');
    const reportId = await reportOf(null, site.hostname);
    try {
      expect(await request(site)).toBe('not_eligible');
      expect(await snapshot.requestSnapshot(site.userId, site.domainId, NOW, reportId)).toBe(
        'queued',
      );
      expect(await rowOf(site)).toMatchObject({ report_id: reportId });
      await processing.processSnapshots(NOW);
      expect(llm.complete.mock.calls[0][1]).toContain('We sell tea.');
      expect(await statusOf(site)).toBe('running');
      const { rows } = await t.pool.query('SELECT user_id FROM analysis_reports WHERE id = $1', [
        reportId,
      ]);
      expect(rows).toEqual([{ user_id: null }]);
    } finally {
      await t.pool.query('DELETE FROM analysis_reports WHERE id = $1', [reportId]);
    }
    // The snapshot stays when its report is deleted.
    expect(await rowOf(site)).toMatchObject({ report_id: null, status: 'running' });
  });

  it('mails the result one time, and not when the click showed it', async () => {
    const site = await free('mail');
    await report(site);
    await request(site);
    await processing.processSnapshots(NOW);
    expect(mails).not.toHaveBeenCalled();
    await endRuns(site, 20, 2);
    await processing.processSnapshots(NOW);
    await processing.processSnapshots(NOW);
    const ours = mails.mock.calls.filter(([mail]) => mail.text.includes(site.hostname));
    expect(ours).toHaveLength(1);
    expect(ours[0][0].subject).toContain('2 of 20');
    expect(await rowOf(site)).toMatchObject({ status: 'done', notified_at: NOW });

    // The second account gets the stored result at its click, so no mail is due.
    const second = await sameHost('mail-second', site);
    await report(second);
    expect(await request(second)).toBe('done');
    mails.mockClear();
    await processing.processSnapshots(NOW);
    expect(mails.mock.calls.filter(([mail]) => mail.text.includes(site.hostname))).toEqual([]);
  });

  it('does not start from the report of another account', async () => {
    const site = await free('mine');
    const other = await free('other-owner');
    const reportId = await reportOf(other.userId, site.hostname);
    expect(await snapshot.requestSnapshot(site.userId, site.domainId, NOW, reportId)).toBe(
      'not_eligible',
    );
    expect(await rowOf(site)).toBeUndefined();
  });

  it('from the request to the result: the profile, 5 prompts, 20 runs, one start', async () => {
    const site = await free('full');
    expect(await request(site)).toBe('not_eligible');
    await report(site, 'processing');
    await report(site, 'complete', '');
    await report(site, 'complete', null);
    expect(await request(site)).toBe('not_eligible');
    await report(site);
    expect(await Promise.all([request(site), request(site)])).toEqual(['queued', 'queued']);
    expect(await rowOf(site)).toMatchObject({ requested_at: NOW, completed_at: null });

    await processing.processSnapshots(NOW);
    expect(llm.complete).toHaveBeenCalledTimes(1);
    expect(llm.complete.mock.calls[0][1]).toContain('We sell beans.');
    expect(await statusOf(site)).toBe('running');
    expect(await profileOf(site)).toMatchObject({
      status: 'draft',
      brand_names: ['Acme Beans', site.hostname],
      country: 'US',
      language: 'en',
      reviewed_at: null,
      search_console_consent_at: null,
    });
    const runs = await runsOf(site);
    expect(runs).toHaveLength(20);
    expect(new Set(runs.map((r) => `${r.kind} ${r.status} ${r.run_date}`))).toEqual(
      new Set([`snapshot pending ${TODAY}`]),
    );
    expect(await startedToday()).toBe(1);

    // Still open: nothing ends, and nothing starts again.
    await processing.processSnapshots(NOW);
    expect(await statusOf(site)).toBe('running');
    expect((await view(site)).answers).toBe(0);

    await endRuns(site, 18, 3);
    await processing.processSnapshots(NOW);
    expect(await rowOf(site)).toMatchObject({ status: 'done', completed_at: NOW });
    const result = await view(site);
    expect(result).toMatchObject({ status: 'done', answers: 18, mentioned: 3 });
    expect(result.engines).toHaveLength(4);
    expect([...result.prompts].sort()).toEqual([0, 1, 2, 3, 4].map((i) => `question ${i}`));
    expect(llm.complete).toHaveBeenCalledTimes(1);
  });

  it('a snapshot without one done answer is failed and is never reused', async () => {
    const site = await free('no-answer');
    await enqueue(site);
    await processing.processSnapshots(NOW);
    await endRuns(site, 0, 0);
    await processing.processSnapshots(NOW);
    expect(await rowOf(site)).toMatchObject({ status: 'failed', completed_at: null });
    const other = await sameHost('no-answer-2', site);
    await report(other);
    expect(await request(other)).toBe('queued');
  });

  it('2 calls at the same time start the same row once', async () => {
    const site = await free('race');
    await enqueue(site);
    // Both calls have their draft before one of them can store it.
    let arrived = 0;
    let open = () => {};
    const both = new Promise<void>((resolve) => void (open = resolve));
    llm.complete.mockImplementation(async () => {
      if (++arrived === 2) open();
      await both;
      return ANSWER;
    });
    await Promise.all([processing.processSnapshots(NOW), processing.processSnapshots(NOW)]);
    expect(arrived).toBe(2);
    expect(await statusOf(site)).toBe('running');
    expect(await runsOf(site)).toHaveLength(20);
    expect(await startedToday()).toBe(1);
  });

  /** Sets the snapshot budget to what is used now plus `room` credits. */
  const leaveRoom = async (room: number) => {
    const client = await t.pool.connect();
    try {
      const usage = await spend.readSpendUsage(client, NOW, limitsOf());
      const { rows } = await client.query(
        `SELECT COALESCE(SUM(CASE WHEN engine IN ('chatgpt', 'aioverview') THEN 5 ELSE 4 END), 0)::int AS n
         FROM ai_tracking_runs WHERE kind = 'snapshot' AND status = 'pending'`,
      );
      const credits = usage.snapshotMonthCredits + rows[0].n + room;
      vi.stubEnv('AI_SNAPSHOT_MONTHLY_CAP_USD', String((credits * 0.4) / 1000));
    } finally {
      client.release();
    }
  };

  it('with 2 waiting rows and a budget for 1, only the first one starts', async () => {
    const first = await free('budget-1');
    const second = await free('budget-2');
    await enqueue(first, 1);
    await enqueue(second, 2);
    await leaveRoom(179);
    await processing.processSnapshots(NOW);
    expect([await statusOf(first), await statusOf(second)]).toEqual(['running', 'queued']);
    expect(llm.complete).toHaveBeenCalledTimes(1);
    expect(await runsOf(second)).toEqual([]);
    expect(await profileOf(second)).toBeUndefined();

    await leaveRoom(90);
    await processing.processSnapshots(NOW);
    expect(await statusOf(second)).toBe('running');
  });

  it('2 workers that start 2 rows at the same time cannot pass the budget together', async () => {
    const first = await free('budget-a');
    const second = await free('budget-b');
    await enqueue(first, 2);
    await leaveRoom(179);
    let open = () => {};
    const both = new Promise<void>((resolve) => void (open = resolve));
    llm.complete.mockImplementation(async () => {
      await both;
      return ANSWER;
    });
    const a = processing.processSnapshots(NOW);
    await vi.waitFor(() => expect(llm.complete).toHaveBeenCalledTimes(1), { timeout: 10_000 });
    // Older than the first row, so the second worker drafts this one.
    await enqueue(second, 1);
    const b = processing.processSnapshots(NOW);
    await vi.waitFor(() => expect(llm.complete).toHaveBeenCalledTimes(2), { timeout: 10_000 });
    expect(llm.complete.mock.calls[1][1]).toContain(second.hostname);
    open();
    await Promise.all([a, b]);
    expect([await statusOf(first), await statusOf(second)].sort()).toEqual(['queued', 'running']);
    expect(await startedToday()).toBe(1);
  });

  it('a start by another worker during the draft keeps the row queued', async () => {
    const site = await free('budget-race');
    const other = await free('budget-race-2');
    await enqueue(site);
    await leaveRoom(90);
    llm.complete.mockImplementation(async () => {
      await t.run(other.domainId, { kind: 'snapshot' });
      return ANSWER;
    });
    await processing.processSnapshots(NOW);
    expect(llm.complete).toHaveBeenCalledTimes(1);
    expect(await statusOf(site)).toBe('queued');
    expect(await runsOf(site)).toEqual([]);
    expect(await startedToday()).toBe(0);
  });

  it('a paid owner and an archived domain do not start and do not block', async () => {
    const paid = await free('paid', { plan: 'pro' });
    const archived = await free('archived', { archived: true });
    const site = await free('behind');
    for (const [i, s] of [paid, archived, site].entries()) await enqueue(s, i);
    await processing.processSnapshots(NOW);
    expect(await Promise.all([paid, archived, site].map(statusOf))).toEqual([
      'queued',
      'queued',
      'running',
    ]);
  });

  it('a recent result of the same hostname is reused, until its source is gone', async () => {
    const source = await free('source');
    await enqueue(source);
    await processing.processSnapshots(NOW);
    await endRuns(source, 20, 7);
    await processing.processSnapshots(daysAgo(29));
    const reuser = await sameHost('reuser', source);
    await report(reuser);
    expect(await request(reuser)).toBe('done');
    expect(await rowOf(reuser)).toMatchObject({
      reused_from_user_id: source.userId,
      completed_at: NOW,
    });
    const shown = await view(reuser);
    expect(shown).toEqual(await view(source));
    expect(shown).toMatchObject({ status: 'done', answers: 20, mentioned: 7 });
    expect(JSON.stringify(shown)).not.toContain(source.userId);
    expect(JSON.stringify(shown)).not.toContain(source.domainId);
    expect(await runsOf(reuser)).toEqual([]);

    // A reused row is never a source: the third account points at the first one.
    const third = await sameHost('third', source);
    await report(third);
    expect(await request(third)).toBe('done');
    expect((await rowOf(third))!.reused_from_user_id).toBe(source.userId);

    await t.pool.query('DELETE FROM users WHERE id = $1', [source.userId]);
    expect(await view(reuser)).toMatchObject({ status: 'queued', answers: 0, prompts: [] });
    expect(await Promise.all([request(reuser), request(reuser)])).toEqual(['queued', 'queued']);
    expect(await rowOf(reuser)).toMatchObject({ reused_from_user_id: null, completed_at: null });
    // The rows of the other reusers are no source for a new account.
    const fourth = await sameHost('fourth', source);
    await report(fourth);
    expect(await request(fourth)).toBe('queued');
  });

  it('counts only real answers: no empty one and no absent overview', async () => {
    const site = await free('counted');
    await enqueue(site);
    await processing.processSnapshots(NOW);
    await endRuns(site, 20, 20);
    const first = (engine: string) =>
      `id = (SELECT id FROM ai_tracking_runs WHERE domain_id = $1 AND engine = '${engine}' LIMIT 1)`;
    for (const change of [
      `aio_present = FALSE, mentioned = FALSE WHERE ${first('aioverview')}`,
      `empty_answer = TRUE WHERE ${first('gemini')}`,
    ]) {
      await t.pool.query(`UPDATE ai_tracking_runs SET ${change}`, [site.domainId]);
    }
    await processing.processSnapshots(NOW);
    const shown = await view(site);
    expect(shown).toMatchObject({ status: 'done', answers: 18, mentioned: 18 });
    expect(shown.engines.map((e) => [e.engine, e.answers])).toEqual([
      ['chatgpt', 5],
      ['aioverview', 4],
      ['aimode', 5],
      ['gemini', 4],
    ]);
  });

  it('a snapshot with only absent overviews and empty answers is failed', async () => {
    const site = await free('not-counted');
    await enqueue(site);
    await processing.processSnapshots(NOW);
    await endRuns(site, 20, 0);
    await t.pool.query(
      `UPDATE ai_tracking_runs SET aio_present = CASE WHEN engine = 'aioverview' THEN FALSE END,
         empty_answer = engine <> 'aioverview' WHERE domain_id = $1`,
      [site.domainId],
    );
    await processing.processSnapshots(NOW);
    expect(await rowOf(site)).toMatchObject({ status: 'failed', completed_at: null });
  });

  it('a site without page text makes no LLM call, and the account can ask again after a scan', async () => {
    const site = await free('no-text');
    await insert(site);
    await processing.processSnapshots(NOW);
    expect(llm.complete).not.toHaveBeenCalled();
    expect(await rowOf(site)).toBeUndefined();
    expect(await profileOf(site)).toBeUndefined();
    await report(site);
    expect(await request(site)).toBe('queued');
  });

  it('2 waiting rows of one hostname: the second one waits, then gets the result of the first', async () => {
    const first = await free('host-1');
    const second = await sameHost('host-2', first);
    const other = await free('host-other');
    await enqueue(first, 1);
    await enqueue(second, 2);
    await enqueue(other, 3);
    await processing.processSnapshots(NOW);
    expect(await Promise.all([first, second, other].map(statusOf))).toEqual([
      'running',
      'queued',
      'running',
    ]);
    await processing.processSnapshots(NOW);
    expect(await statusOf(second)).toBe('queued');
    expect(llm.complete).toHaveBeenCalledTimes(2);

    // The reuse costs nothing, so a limit does not stop it.
    vi.stubEnv('AI_SNAPSHOT_DAILY_CAP', '1');
    await endRuns(first, 20, 4);
    await processing.processSnapshots(NOW);
    expect(await rowOf(second)).toMatchObject({
      status: 'done',
      reused_from_user_id: first.userId,
      completed_at: NOW,
    });
    expect(await view(second)).toMatchObject({ answers: 20, mentioned: 4 });
    expect(await runsOf(second)).toEqual([]);
  });

  it.each([
    ['runs', 'queued', null],
    ['is done', 'done', 'reused'],
  ])(
    '2 workers draft 2 rows of one hostname: when the first one %s, the second one does not start',
    async (state, expected, reused) => {
      const tag = state.replace(' ', '-');
      const first = await free(`twin-a-${tag}`);
      const second = await sameHost(`twin-b-${tag}`, first);
      await enqueue(first, 2);
      const opens: (() => void)[] = [];
      llm.complete.mockImplementation(async () => {
        // Only the first 2 drafts wait, so a wrong third one cannot hang the test.
        if (opens.length < 2) await new Promise<void>((resolve) => void opens.push(resolve));
        return ANSWER;
      });
      const a = processing.processSnapshots(NOW);
      await vi.waitFor(() => expect(opens).toHaveLength(1), { timeout: 10_000 });
      await enqueue(second, 1);
      const b = processing.processSnapshots(NOW);
      await vi.waitFor(() => expect(opens).toHaveLength(2), { timeout: 10_000 });
      if (state === 'is done') {
        opens[0]();
        await a;
        await endRuns(first, 20, 4);
        await t.pool.query(
          `UPDATE ai_snapshots SET status = 'done', completed_at = $2 WHERE user_id = $1`,
          [first.userId, NOW],
        );
        opens[1]();
        await b;
        expect(await statusOf(second)).toBe(expected);
        expect((await rowOf(second))!.reused_from_user_id).toBe(reused && first.userId);
      } else {
        for (const open of opens) open();
        await Promise.all([a, b]);
        expect([await statusOf(first), await statusOf(second)].sort()).toEqual([
          expected,
          'running',
        ]);
      }
      expect((await runsOf(first)).length + (await runsOf(second)).length).toBe(20);
      expect(await startedToday()).toBe(1);
    },
  );

  it('a result older than 30 days is not reused', async () => {
    const source = await free('old-source');
    await insert(source, { status: 'done', completedAt: daysAgo(31) });
    const site = await sameHost('old', source);
    await report(site);
    expect(await request(site)).toBe('queued');
  });

  it('a waiting snapshot of a removed domain gives its place to the new domain', async () => {
    const site = await free('moved');
    await insert(site);
    await t.pool.query('UPDATE domains SET archived_at = NOW() WHERE id = $1', [site.domainId]);
    const { rows } = await t.pool.query(
      `INSERT INTO domains (user_id, hostname, verification_token) VALUES ($1, $2, 'x') RETURNING id`,
      [site.userId, site.hostname],
    );
    const again = { ...site, domainId: rows[0].id as string };
    await report(again);
    expect(await request(again)).toBe('queued');
    expect((await rowOf(again))!.domain_id).toBe(again.domainId);
  });

  it('an existing profile keeps its values, and its consent does not open Search Console', async () => {
    const saved = await free('saved', { profile: true });
    const consent = await free('consent');
    await t.pool.query(
      `INSERT INTO ai_tracking_profiles (domain_id, schedule, slot_minute, search_console_consent_at)
       VALUES ($1, 'tts', 77, $2)`,
      [consent.domainId, daysAgo(1)],
    );
    const before = { saved: await profileOf(saved), consent: await profileOf(consent) };
    await enqueue(saved, 1);
    await enqueue(consent, 2);
    await processing.processSnapshots(NOW);
    expect([await statusOf(saved), await statusOf(consent)]).toEqual(['running', 'running']);
    expect(await profileOf(saved)).toEqual(before.saved);
    expect(await profileOf(consent)).toEqual({
      ...before.consent,
      brand_names: ['Acme Beans', consent.hostname],
      updated_at: NOW,
    });
    expect(google).not.toHaveBeenCalled();
    const { rows } = await t.pool.query(
      `SELECT DISTINCT source, kind, branded FROM ai_tracking_prompts WHERE domain_id = $1`,
      [consent.domainId],
    );
    expect(rows).toEqual([{ source: 'site_content', kind: 'snapshot', branded: false }]);
  });
});
