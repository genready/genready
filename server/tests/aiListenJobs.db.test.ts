import { afterEach, beforeAll, afterAll, describe, expect, it } from 'vitest';
import { AiTrackingDb, DB_TESTS, OPEN_TIMEOUT_MS } from './helpers/aiTrackingDb';
import { LlmAnswerError, type TrackingLlm } from '../services/aiTracking/llm';

/** Listen jobs on a real database: the weekly create, the claim, the lease and the expiry. */
describe.skipIf(!DB_TESTS)('ai listen jobs on a real database', { timeout: 90_000 }, () => {
  const t = new AiTrackingDb('ai-listen-jobs');
  // A far week: a real job or ledger row of today is never in the way.
  const week = '2031-03-10';
  const now = new Date(`${week}T10:00:00Z`);
  const brokenLlm = {
    complete: () => Promise.reject(new LlmAnswerError('empty')),
  } as TrackingLlm;

  beforeAll(() => t.open(), OPEN_TIMEOUT_MS);
  afterEach(async () => {
    const { resetListenJobState } = await import('../services/listen/jobs');
    resetListenJobState();
    await t.removeSites();
    await t.pool.query(
      `DELETE FROM ai_spend_daily WHERE day >= '2031-01-01' AND day < '2032-01-01'`,
    );
  });
  afterAll(async () => {
    await t.close();
  }, 60_000);

  async function activeSite(name: string, o: { plan?: string; prompts?: number } = {}) {
    const site = await t.site(name, { plan: o.plan, profileStatus: 'active' });
    for (let i = 0; i < (o.prompts ?? 3); i++) {
      await t.prompt(site.domainId, 'track', false, { text: `how to pick crm number ${i}` });
    }
    return site;
  }

  async function jobsOf(domainId: string) {
    const { rows } = await t.pool.query(
      `SELECT week_start::text AS week_start, status, error, topics, attempts, lease_until
       FROM ai_listen_jobs WHERE domain_id = $1 ORDER BY week_start`,
      [domainId],
    );
    return rows;
  }

  it('gives a paid verified site with an active profile 1 waiting job, and a second call adds none', async () => {
    const { createDueJobs } = await import('../services/listen/jobs');
    const site = await activeSite('paid');
    // A branded, a retired and a snapshot prompt are not topics.
    await t.prompt(site.domainId, 'track', false, { text: 'branded one', branded: true });
    await t.prompt(site.domainId, 'track', true, { text: 'retired one' });
    expect(await createDueJobs(now, brokenLlm)).toBeGreaterThanOrEqual(1);
    const jobs = await jobsOf(site.domainId);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      week_start: week,
      status: 'waiting',
      error: null,
      attempts: 0,
    });
    expect([...jobs[0].topics].sort()).toEqual([
      'how to pick crm number 0',
      'how to pick crm number 1',
      'how to pick crm number 2',
    ]);
    await createDueJobs(now, brokenLlm);
    expect(await jobsOf(site.domainId)).toHaveLength(1);
  });

  it('gives no job to a paused site, a Free site, an unverified site or a draft profile', async () => {
    const { createDueJobs, sitesDueForListen } = await import('../services/listen/jobs');
    const paused = await activeSite('paused');
    await t.pool.query('UPDATE domains SET paused_at = NOW() WHERE id = $1', [paused.domainId]);
    const free = await activeSite('free', { plan: 'free' });
    const unverified = await t.site('unverified', { verified: false, profileStatus: 'active' });
    const draft = await t.site('draft');
    const paid = await activeSite('paid');
    const due = (await sitesDueForListen(now, 10_000)).map((s) => s.domainId);
    expect(due).toContain(paid.domainId);
    for (const s of [paused, free, unverified, draft]) expect(due).not.toContain(s.domainId);
    await createDueJobs(now, brokenLlm);
    for (const s of [paused, free, unverified, draft]) expect(await jobsOf(s.domainId)).toEqual([]);
  });

  it('puts never-listened sites first and keeps to the limit', async () => {
    const { sitesDueForListen } = await import('../services/listen/jobs');
    const old = await activeSite('old');
    const fresh = await activeSite('fresh');
    await t.pool.query(
      `INSERT INTO ai_listen_jobs (domain_id, week_start, topics, status) VALUES ($1, '2031-03-03', ARRAY['a b'], 'done')`,
      [old.domainId],
    );
    const due = (await sitesDueForListen(now, 10_000)).map((s) => s.domainId);
    expect(due.indexOf(fresh.domainId)).toBeLessThan(due.indexOf(old.domainId));
    expect(await sitesDueForListen(now, 1)).toHaveLength(1);
  });

  it('skips the job with error capped when the month spend is at the cap', async () => {
    const { createDueJobs } = await import('../services/listen/jobs');
    const site = await activeSite('capped');
    await t.pool.query(
      `INSERT INTO ai_spend_daily (day, kind, credits) VALUES ($1, 'listen', $2)`,
      [week, 100_000_000],
    );
    await createDueJobs(now, brokenLlm);
    const jobs = await jobsOf(site.domainId);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ status: 'skipped', error: 'capped' });
  });

  it('counts the 10 Reddit SERP calls of the fallback reserve in the estimate of a job', async () => {
    const { createDueJobs } = await import('../services/listen/jobs');
    const { listenLimits } = await import('../services/listen/config');
    const limits = listenLimits();
    // Room for the 220 records of a job, and for 5 SERP calls only.
    const roomUsd = (220 * limits.usdPer1kRecords + 5 * limits.usdPer1kSerp) / 1000;
    await t.pool.query(
      `INSERT INTO ai_spend_daily (day, kind, credits) VALUES ($1, 'listen', $2)`,
      [week, Math.floor(((limits.capUsd - roomUsd) / limits.usdPer1kRecords) * 1000)],
    );
    const site = await activeSite('serpest');
    await createDueJobs(now, brokenLlm);
    expect((await jobsOf(site.domainId))[0]).toMatchObject({ status: 'skipped', error: 'capped' });
  });

  it('counts the comments of 5 thread cards (125 records) in the estimate of a job', async () => {
    const { createDueJobs } = await import('../services/listen/jobs');
    const { listenLimits } = await import('../services/listen/config');
    const limits = listenLimits();
    // Room for the SERP calls and 95 posts + 25 comments, not for 125 comments.
    const roomUsd = (130 * limits.usdPer1kRecords + 10 * limits.usdPer1kSerp) / 1000;
    await t.pool.query(
      `INSERT INTO ai_spend_daily (day, kind, credits) VALUES ($1, 'listen', $2)`,
      [week, Math.floor(((limits.capUsd - roomUsd) / limits.usdPer1kRecords) * 1000)],
    );
    const site = await activeSite('commentest');
    await createDueJobs(now, brokenLlm);
    expect((await jobsOf(site.domainId))[0]).toMatchObject({ status: 'skipped', error: 'capped' });
  });

  it('skips a site without prompts with error no_prompts', async () => {
    const { createDueJobs } = await import('../services/listen/jobs');
    const site = await activeSite('empty', { prompts: 0 });
    await createDueJobs(now, brokenLlm);
    expect((await jobsOf(site.domainId))[0]).toMatchObject({
      status: 'skipped',
      error: 'no_prompts',
    });
  });

  /** Month spend that leaves room for `jobs` jobs and a half. Reads the limits and the estimate the code uses. */
  async function leaveRoomFor(jobs: number) {
    const { listenLimits, xEnabled } = await import('../services/listen/config');
    const limits = listenLimits();
    // 90 keyword posts and 5 cited threads, 5 thread cards x 25 comments, 60 X posts.
    const perJob = 95 + 125 + (xEnabled() ? 60 : 0);
    // 10 Reddit SERP calls (the fallback reserve), and 10 more with X.
    const serpPerJob = 10 + (xEnabled() ? 10 : 0);
    const usdPerJob = (perJob * limits.usdPer1kRecords + serpPerJob * limits.usdPer1kSerp) / 1000;
    const spentUsd = limits.capUsd - (jobs + 0.5) * usdPerJob;
    await t.pool.query(
      `INSERT INTO ai_spend_daily (day, kind, credits) VALUES ($1, 'listen', $2)`,
      [week, Math.floor((spentUsd / limits.usdPer1kRecords) * 1000)],
    );
  }

  it('counts the jobs of earlier ticks: a pending job and a ledger row near the cap skip the next job', async () => {
    const { createDueJobs } = await import('../services/listen/jobs');
    const pendingSite = await activeSite('pending');
    await t.pool.query(
      `INSERT INTO ai_listen_jobs (domain_id, week_start, topics) VALUES ($1, '2031-03-03', ARRAY['a b'])`,
      [pendingSite.domainId],
    );
    // Room for exactly 1 job, and the pending one takes it.
    await leaveRoomFor(1);
    const site = await activeSite('next');
    await createDueJobs(now, brokenLlm);
    expect((await jobsOf(site.domainId))[0]).toMatchObject({ status: 'skipped', error: 'capped' });
  });

  it('in one call, room for 2 jobs and 3 due sites gives 2 waiting and 1 capped', async () => {
    const { createDueJobs } = await import('../services/listen/jobs');
    await leaveRoomFor(2);
    const sites: Awaited<ReturnType<typeof activeSite>>[] = [];
    for (const n of ['r1', 'r2', 'r3']) sites.push(await activeSite(n));
    expect(await createDueJobs(now, brokenLlm)).toBe(3);
    const statuses: string[] = [];
    for (const s of sites) statuses.push((await jobsOf(s.domainId))[0].status);
    expect(statuses.filter((x) => x === 'waiting')).toHaveLength(2);
    expect(statuses.filter((x) => x === 'skipped')).toHaveLength(1);
  });

  it('a site that fails keeps no slot: the others still get a job, and it is tried again after an hour', async () => {
    const { createDueJobs } = await import('../services/listen/jobs');
    const broken: Awaited<ReturnType<typeof activeSite>>[] = [];
    for (const n of ['b1', 'b2', 'b3']) {
      const s = await t.site(n, { profileStatus: 'active' });
      await t.prompt(s.domainId, 'track', false, { text: 'BROKEN prompt' });
      broken.push(s);
    }
    const healthy = [await activeSite('h1'), await activeSite('h2')];
    // The topics of a broken site hold a NUL byte: Postgres refuses the insert.
    const seen: string[] = [];
    const llm = {
      complete: (_i: string, input: string) => {
        seen.push(input);
        if (!input.includes('BROKEN')) return Promise.reject(new LlmAnswerError('empty'));
        const topics = Array.from({ length: 10 }, (_, i) => `broken\u0000 topic ${i}`);
        return Promise.resolve(JSON.stringify({ topics }));
      },
    } as TrackingLlm;
    const brokenCalls = () => seen.filter((i) => i.includes('BROKEN')).length;
    for (let tick = 0; tick < 3; tick++) await createDueJobs(now, llm);
    for (const s of healthy) expect(await jobsOf(s.domainId)).toHaveLength(1);
    for (const s of broken) expect(await jobsOf(s.domainId)).toEqual([]);
    const before = brokenCalls();
    expect(before).toBe(3);
    // Within the hour the broken sites are not tried again.
    await createDueJobs(new Date(now.getTime() + 30 * 60_000), llm);
    expect(brokenCalls()).toBe(before);
    // After the hour they are.
    await createDueJobs(new Date(now.getTime() + 61 * 60_000), llm);
    expect(brokenCalls()).toBe(before + 3);
  });

  it('creates at most 3 jobs in one call', async () => {
    const { createDueJobs } = await import('../services/listen/jobs');
    const sites: Awaited<ReturnType<typeof activeSite>>[] = [];
    for (const n of ['a', 'b', 'c', 'd', 'e']) sites.push(await activeSite(n));
    expect(await createDueJobs(now, brokenLlm)).toBe(3);
    const counts = await Promise.all(sites.map(async (s) => (await jobsOf(s.domainId)).length));
    expect(counts.reduce((a, b) => a + b, 0)).toBe(3);
  });

  it('2 concurrent claims never return the same job, and a claim sets the lease and the attempt', async () => {
    const { claimJobs } = await import('../services/listen/jobs');
    const sites: string[] = [];
    for (const n of ['c1', 'c2', 'c3', 'c4']) {
      const s = await activeSite(n);
      await t.pool.query(
        `INSERT INTO ai_listen_jobs (domain_id, week_start, topics) VALUES ($1, $2, ARRAY['a b'])`,
        [s.domainId, week],
      );
      sites.push(s.domainId);
    }
    const [a, b] = await Promise.all([
      claimJobs('waiting', now, 100),
      claimJobs('waiting', now, 100),
    ]);
    const mine = (rows: { domainId: string }[]) =>
      rows.map((r) => r.domainId).filter((d) => sites.includes(d));
    const ids = [...mine(a), ...mine(b)];
    expect(ids.sort()).toEqual([...sites].sort());
    const row = a.concat(b).find((r) => r.domainId === sites[0])!;
    expect(row).toMatchObject({
      weekStart: week,
      status: 'waiting',
      topics: ['a b'],
      snapshots: [],
      selection: null,
    });
    expect(row.hostname).toContain('c1');
    expect(row.createdAt).toBeInstanceOf(Date);
    const stored = (await jobsOf(sites[0]))[0];
    expect(stored.attempts).toBe(1);
    expect(new Date(stored.lease_until).getTime()).toBe(now.getTime() + 10 * 60_000);
    // Leased: not claimed again before the lease ends, claimed after.
    expect(mine(await claimJobs('waiting', now, 100))).toEqual([]);
    expect(
      mine(await claimJobs('waiting', new Date(now.getTime() + 11 * 60_000), 100)),
    ).toHaveLength(4);
    // Another status is not claimed.
    expect(mine(await claimJobs('collecting', new Date(now.getTime() + 60 * 60_000), 100))).toEqual(
      [],
    );
  });

  it('a released job can be claimed again in the same tick', async () => {
    const { claimJobs, releaseJob } = await import('../services/listen/jobs');
    const site = await activeSite('release');
    await t.pool.query(
      `INSERT INTO ai_listen_jobs (domain_id, week_start, topics) VALUES ($1, $2, ARRAY['a b'])`,
      [site.domainId, week],
    );
    const has = (rows: { domainId: string }[]) => rows.some((r) => r.domainId === site.domainId);
    expect(has(await claimJobs('waiting', now, 100))).toBe(true);
    expect(has(await claimJobs('waiting', now, 100))).toBe(false);
    await releaseJob(site.domainId, week);
    expect((await jobsOf(site.domainId))[0].lease_until).toBeNull();
    expect(has(await claimJobs('waiting', now, 100))).toBe(true);
  });

  it('finishJob stores the status, the error, the counts and the selection', async () => {
    const { finishJob } = await import('../services/listen/jobs');
    const site = await activeSite('finish');
    await t.pool.query(
      `INSERT INTO ai_listen_jobs (domain_id, week_start, topics, lease_until) VALUES ($1, $2, ARRAY['a b'], NOW())`,
      [site.domainId, week],
    );
    await finishJob(site.domainId, week, 'done', {
      counts: { posts: 4 },
      selection: { threads: [], topics: [] },
    });
    const { rows } = await t.pool.query(
      'SELECT status, error, counts, selection, lease_until, done_at FROM ai_listen_jobs WHERE domain_id = $1',
      [site.domainId],
    );
    expect(rows[0]).toMatchObject({
      status: 'done',
      error: null,
      counts: { posts: 4 },
      selection: { threads: [], topics: [] },
      lease_until: null,
    });
    expect(rows[0].done_at).not.toBeNull();
    await finishJob(site.domainId, week, 'failed', { error: 'boom' });
    const after = (
      await t.pool.query('SELECT status, error, counts FROM ai_listen_jobs WHERE domain_id = $1', [
        site.domainId,
      ])
    ).rows[0];
    expect(after).toEqual({ status: 'failed', error: 'boom', counts: { posts: 4 } });
  });

  it('expireJobs fails a waiting or collecting job older than 6 hours, and only that', async () => {
    const { expireJobs } = await import('../services/listen/jobs');
    const old = await activeSite('old-job');
    const young = await activeSite('young-job');
    const doneOld = await activeSite('done-job');
    const collecting = await activeSite('collecting-job');
    const insert = (id: string, status: string, ageH: number) =>
      t.pool.query(
        `INSERT INTO ai_listen_jobs (domain_id, week_start, topics, status, created_at)
         VALUES ($1, $2, ARRAY['a b'], $3, $4)`,
        [id, week, status, new Date(now.getTime() - ageH * 3_600_000)],
      );
    await insert(old.domainId, 'waiting', 7);
    await insert(young.domainId, 'waiting', 5);
    await insert(doneOld.domainId, 'done', 30);
    await insert(collecting.domainId, 'collecting', 8);
    expect(await expireJobs(now)).toBeGreaterThanOrEqual(2);
    expect((await jobsOf(old.domainId))[0]).toMatchObject({ status: 'failed', error: 'timeout' });
    expect((await jobsOf(collecting.domainId))[0]).toMatchObject({
      status: 'failed',
      error: 'timeout',
    });
    expect((await jobsOf(young.domainId))[0].status).toBe('waiting');
    expect((await jobsOf(doneOld.domainId))[0].status).toBe('done');
  });

  it('expireJobs counts the estimate of each ref that still runs: Bright Data bills it', async () => {
    const { expireJobs } = await import('../services/listen/jobs');
    const site = await activeSite('expire-spend');
    const refs = [
      { call: 'reddit_posts_keyword', snapshotId: 'k-1', state: 'running' },
      { call: 'reddit_posts_url', snapshotId: 'u-1', state: 'running' },
      {
        call: 'serp',
        source: 'reddit',
        snapshotId: null,
        state: 'stored',
        keyword: 'a b',
        urls: [],
      },
      { call: 'x_posts_url', snapshotId: 'x-1', state: 'running' },
    ];
    await t.pool.query(
      `INSERT INTO ai_listen_jobs (domain_id, week_start, topics, status, snapshots, created_at)
       VALUES ($1, $2, ARRAY['a b'], 'collecting', $3::jsonb, $4)`,
      [site.domainId, week, JSON.stringify(refs), new Date(now.getTime() - 8 * 3_600_000)],
    );
    await expireJobs(now);
    const { rows } = await t.pool.query(
      `SELECT kind, credits::int AS n FROM ai_spend_daily WHERE day = $1 ORDER BY kind`,
      [week],
    );
    // 10 topics x 9 keyword posts, 5 cited threads (a URL ref without a purpose holds cited
    // threads), and 10 topics x 6 X posts.
    expect(rows).toEqual([{ kind: 'listen', n: 155 }]);
    // A second call finds nothing to expire and counts nothing more.
    await expireJobs(now);
    const again = await t.pool.query(
      `SELECT SUM(credits)::int AS n FROM ai_spend_daily WHERE day = $1`,
      [week],
    );
    expect(again.rows[0].n).toBe(155);
  });

  it('deferJob leases a job for 5 minutes: no claim before, a claim after', async () => {
    const { claimJobs, deferJob } = await import('../services/listen/jobs');
    const site = await activeSite('defer');
    await t.pool.query(
      `INSERT INTO ai_listen_jobs (domain_id, week_start, topics) VALUES ($1, $2, ARRAY['a b'])`,
      [site.domainId, week],
    );
    const has = (rows: { domainId: string }[]) => rows.some((r) => r.domainId === site.domainId);
    expect(has(await claimJobs('waiting', now, 100))).toBe(true);
    await deferJob(site.domainId, week, now);
    expect(new Date((await jobsOf(site.domainId))[0].lease_until).getTime()).toBe(
      now.getTime() + 5 * 60_000,
    );
    expect(has(await claimJobs('waiting', new Date(now.getTime() + 4 * 60_000), 100))).toBe(false);
    expect(has(await claimJobs('waiting', new Date(now.getTime() + 6 * 60_000), 100))).toBe(true);
  });

  it('expireJobs ends a job in its comments step done with timeout_comments, so its cards stay', async () => {
    const { expireJobs } = await import('../services/listen/jobs');
    const site = await activeSite('expire-comments');
    const selection = {
      threads: [
        { url: 'https://www.reddit.com/r/a/comments/x1/', fit: 'F', promptIds: [], cited: false },
      ],
      topics: [],
    };
    await t.pool.query(
      `INSERT INTO ai_listen_jobs (domain_id, week_start, topics, status, snapshots, selection, created_at)
       VALUES ($1, $2, ARRAY['a b'], 'collecting', $3::jsonb, $4::jsonb, $5)`,
      [
        site.domainId,
        week,
        JSON.stringify([
          { call: 'reddit_posts_url', snapshotId: 'u-1', state: 'stored' },
          {
            call: 'reddit_comments_url',
            snapshotId: 'c-1',
            state: 'running',
            urls: [
              'https://www.reddit.com/r/a/comments/x1/',
              'https://www.reddit.com/r/a/comments/x2/',
            ],
          },
        ]),
        JSON.stringify(selection),
        new Date(now.getTime() - 7 * 3_600_000),
      ],
    );
    expect(await expireJobs(now)).toBeGreaterThanOrEqual(1);
    const { rows } = await t.pool.query(
      'SELECT status, error, selection, done_at FROM ai_listen_jobs WHERE domain_id = $1',
      [site.domainId],
    );
    expect(rows[0]).toMatchObject({ status: 'done', error: 'timeout_comments', selection });
    expect(rows[0].done_at).not.toBeNull();
    // The comments request that still runs is billed: 25 records for each of its 2 threads.
    const spend = await t.pool.query(
      `SELECT SUM(credits)::int AS n FROM ai_spend_daily WHERE day = $1 AND kind = 'listen'`,
      [week],
    );
    expect(spend.rows[0].n).toBe(50);
  });
});
