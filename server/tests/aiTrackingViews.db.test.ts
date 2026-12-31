import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { AiTrackingDb, DB_TESTS, OPEN_TIMEOUT_MS, type Site } from './helpers/aiTrackingDb';

/**
 * The SQL of views.ts that the mocked suite cannot prove. See
 * helpers/aiTrackingDb.ts for the guard and the lock.
 */
/** A Wednesday. Its week starts on 2001-03-05. */
const NOW = new Date('2001-03-07T10:00:00Z');
const MONDAY = '2001-03-05';

describe.skipIf(!DB_TESTS)('ai tracking views on a real database', { timeout: 60_000 }, () => {
  const t = new AiTrackingDb('ai-views-db');
  let views: typeof import('../services/aiTracking/views');
  let totals: typeof import('../services/aiTracking/totals');
  let count = 0;

  beforeAll(async () => {
    await t.open();
    views = await import('../services/aiTracking/views');
    totals = await import('../services/aiTracking/totals');
  }, OPEN_TIMEOUT_MS);
  afterEach(() => t.settleRuns());
  afterAll(() => t.close(), 60_000);

  /** A site whose profile is active and reviewed. */
  const newSite = async () => {
    const site = await t.site(`site-${++count}`, {
      profileStatus: 'active',
      nextRunDate: '2001-03-09',
    });
    await t.pool.query('UPDATE ai_tracking_profiles SET reviewed_at = $2 WHERE domain_id = $1', [
      site.domainId,
      NOW,
    ]);
    return site;
  };
  const overview = (site: Site, range: '12w' | '6m' | 'all' = '12w') =>
    views.getOverview(site.userId, site.domainId, range, NOW);

  /** A finished answer that cites the given hosts of this file. */
  const done = async (
    site: Site,
    o: Parameters<typeof t.run>[1] = {},
    facts: { mentioned?: boolean; aioPresent?: boolean | null; empty?: boolean } = {},
    hosts: string[] = [],
  ) => {
    const id = await t.run(site.domainId, { status: 'done', runDate: MONDAY, ...o });
    await t.pool.query(
      `UPDATE ai_tracking_runs SET mentioned = $2, cited = false, aio_present = $3, empty_answer = $4
       WHERE id = $1`,
      [id, facts.mentioned ?? false, facts.aioPresent ?? null, facts.empty ?? false],
    );
    for (const [i, host] of hosts.entries()) {
      const fullHost = `${t.sourceHost}.${host}`;
      const { rows } = await t.pool.query(
        `INSERT INTO ai_source_urls (url, host, first_label) VALUES ($1, $2, $3)
         ON CONFLICT (url) DO UPDATE SET host = EXCLUDED.host RETURNING id`,
        [`https://${fullHost}/${i}`, fullHost, `label ${i}`],
      );
      await t.pool.query(
        'INSERT INTO ai_answer_sources (run_id, position, source_url_id) VALUES ($1, $2, $3)',
        [id, i + 1, rows[0].id],
      );
    }
    return id;
  };
  const brandedPrompt = async (site: Site) => {
    const id = await t.prompt(site.domainId);
    await t.pool.query('UPDATE ai_tracking_prompts SET branded = true WHERE id = $1', [id]);
    return id;
  };

  it('the overview reads the weeks of the range, and the newest week always', async () => {
    const site = await newSite();
    for (const runDate of ['2000-01-03', '2000-12-11', '2000-12-18', MONDAY]) {
      await done(site, { runDate }, { mentioned: true });
      await totals.recomputeWeek(site.domainId, runDate);
    }
    const weeksOf = async (range: '12w' | '6m' | 'all') =>
      (await overview(site, range)).series.map((w) => w.weekStart);
    // 12 weeks with the current one: 2000-12-18 is the first.
    expect(await weeksOf('12w')).toEqual(['2000-12-18', MONDAY]);
    expect(await weeksOf('6m')).toEqual(['2000-12-11', '2000-12-18', MONDAY]);
    expect(await weeksOf('all')).toEqual(['2000-01-03', '2000-12-11', '2000-12-18', MONDAY]);

    const view = await overview(site);
    expect(view).toMatchObject({ state: 'active', capacity: 'ok', nextCheck: '2001-03-09' });
    expect(view.latestWeek).toMatchObject({ weekStart: MONDAY, answers: 1, mentionedPct: 100 });

    const later = new Date('2003-01-01T00:00:00Z');
    const old = await views.getOverview(site.userId, site.domainId, '12w', later);
    expect(old.latestWeek?.weekStart).toBe(MONDAY);
    expect(old.series).toEqual([]);
  });

  it('the prompt changes are the distinct days of the retired track prompts in the range', async () => {
    const site = await newSite();
    await done(site);
    await totals.recomputeWeek(site.domainId, MONDAY);
    const retire = async (at: string, kind = 'track') =>
      t.pool.query('UPDATE ai_tracking_prompts SET retired_at = $2 WHERE id = $1', [
        await t.prompt(site.domainId, kind),
        at,
      ]);
    await retire('2001-03-06T23:30:00Z');
    await retire('2001-03-06T01:00:00Z');
    await retire('2001-03-05T00:00:00Z');
    await retire('2001-03-04T23:59:00Z');
    await retire('2001-03-07T01:00:00Z', 'snapshot');
    expect((await overview(site)).promptChanges).toEqual(['2001-03-05', '2001-03-06']);
  });

  it('a prompt that is added later is a change, the first prompts and snapshot prompts are not', async () => {
    const site = await newSite();
    const create = async (at: string, kind = 'track', promptId?: string) =>
      t.pool.query('UPDATE ai_tracking_prompts SET created_at = $2 WHERE id = $1', [
        promptId ?? (await t.prompt(site.domainId, kind)),
        at,
      ]);
    const first = await t.prompt(site.domainId);
    await create('2001-03-05T08:00:00Z', 'track', first);
    await done(site, { promptId: first });
    await create('2001-03-05T23:30:00Z');
    await create('2001-03-01T08:00:00Z', 'snapshot');
    await create('2001-03-07T08:00:00Z', 'snapshot');
    await totals.recomputeWeek(site.domainId, MONDAY);
    expect((await overview(site)).promptChanges).toEqual([]);

    await create('2001-03-06T00:10:00Z');
    await create('2001-03-06T09:00:00Z');
    expect((await overview(site)).promptChanges).toEqual(['2001-03-06']);
  });

  it('the top sources count each answer of the week once per host', async () => {
    const site = await newSite();
    const other = await newSite();
    await done(site, {}, {}, ['a', 'a', 'b']);
    await done(site, { engine: 'gemini', runDate: '2001-03-11' }, {}, ['b']);
    await done(site, { runDate: '2001-03-12' }, {}, ['next']);
    await done(site, { kind: 'snapshot' }, {}, ['snapshot']);
    await done(site, { promptId: await brandedPrompt(site) }, {}, ['branded']);
    await done(site, { engine: 'aioverview' }, { aioPresent: false }, ['hidden']);
    await done(other, {}, {}, ['other']);
    expect(await views.getTopSources(site.domainId, MONDAY)).toEqual([
      { host: `${t.sourceHost}.b`, count: 2 },
      { host: `${t.sourceHost}.a`, count: 1 },
    ]);
  });

  it('the top sources are at most 10', async () => {
    const site = await newSite();
    await done(
      site,
      {},
      {},
      Array.from({ length: 12 }, (_, i) => `h${i}`),
    );
    expect(await views.getTopSources(site.domainId, MONDAY)).toHaveLength(10);
  });

  it('the prompts show the newest run that was sent, per engine', async () => {
    const site = await newSite();
    const promptId = await t.prompt(site.domainId);
    await t.prompt(site.domainId, 'track', true);
    await t.prompt(site.domainId, 'snapshot');
    const unasked = await t.prompt(site.domainId);
    await done(site, { promptId, runDate: '2001-03-05' }, { mentioned: true });
    const newest = await done(site, { promptId, runDate: '2001-03-07' });
    const sent = await done(site, { promptId, engine: 'gemini' }, { mentioned: true });
    await t.run(site.domainId, {
      promptId,
      engine: 'gemini',
      runDate: '2001-03-07',
      status: 'skipped',
    });
    const noAio = await done(site, { promptId, engine: 'aioverview' }, { aioPresent: false });
    const empty = await done(site, { promptId, engine: 'aimode' }, { empty: true });

    const { prompts, ...profile } = await views.getProfileView(site.domainId);
    expect(profile).toEqual({ brandNames: ['GenReady'], country: 'BG', language: 'bg' });
    expect(prompts.map((p) => p.id).sort()).toEqual([promptId, unasked].sort());
    expect(prompts.find((p) => p.id === promptId)?.latest).toEqual({
      chatgpt: { runId: newest, runDate: '2001-03-07', result: 'not_named' },
      gemini: { runId: sent, runDate: MONDAY, result: 'named' },
      aioverview: { runId: noAio, runDate: MONDAY, result: 'no_aio' },
      aimode: { runId: empty, runDate: MONDAY, result: 'failed' },
    });
    expect(prompts.find((p) => p.id === unasked)?.latest).toEqual({
      chatgpt: null,
      aioverview: null,
      aimode: null,
      gemini: null,
    });
  });

  it('the public results keep the newest answer while a new run waits', async () => {
    const site = await newSite();
    const promptId = await t.prompt(site.domainId);
    const old = await done(site, { promptId });
    const open = await t.run(site.domainId, {
      promptId,
      status: 'submitted',
      runDate: '2001-03-07',
    });
    await t.run(site.domainId, {
      promptId,
      engine: 'gemini',
      status: 'pending',
      runDate: '2001-03-07',
    });
    const latestOf = async (options?: { finishedOnly: boolean }) =>
      (await views.getProfileView(site.domainId, options)).prompts[0].latest;
    expect((await latestOf()).chatgpt).toMatchObject({ runId: open, result: 'pending' });
    expect(await latestOf({ finishedOnly: true })).toMatchObject({
      chatgpt: { runId: old, runDate: MONDAY, result: 'not_named' },
      gemini: null,
    });
  });

  it('an answer has its sources in order, and belongs to one domain', async () => {
    const site = await newSite();
    const other = await newSite();
    const runId = await done(site, {}, {}, ['a', 'b']);
    await t.pool.query(
      'INSERT INTO ai_answer_texts (run_id, text, created_at) VALUES ($1, $2, $3)',
      [runId, 'the answer', NOW],
    );
    expect(await views.getAnswer(site.domainId, runId, NOW)).toEqual({
      runId,
      engine: 'chatgpt',
      runDate: MONDAY,
      prompt: 'the prompt',
      text: 'the answer',
      sources: [
        { position: 1, url: `https://${t.sourceHost}.a/0`, label: 'label 0' },
        { position: 2, url: `https://${t.sourceHost}.b/1`, label: 'label 1' },
      ],
    });
    const later = new Date(NOW.getTime() + 91 * 86_400_000);
    expect((await views.getAnswer(site.domainId, runId, later))?.text).toBeNull();
    expect(await views.getAnswer(other.domainId, runId, NOW)).toBeNull();
  });

  it('the progress counts the newest open run day of the track runs only', async () => {
    const site = await newSite();
    const progress = (now = NOW) =>
      import('../services/aiTracking/progress').then((m) =>
        m.readProgress(site.domainId, now, { paused: false }),
      );
    const TODAY = '2001-03-07';
    expect(await progress()).toBeNull();
    // A complete day, a snapshot run, and an open day before yesterday: none counts.
    await done(site, { runDate: '2001-03-06' });
    await t.run(site.domainId, { kind: 'snapshot', runDate: TODAY, status: 'pending' });
    await t.run(site.domainId, { runDate: MONDAY, status: 'pending' });
    expect(await progress()).toBeNull();
    const submitted = new Date(NOW.getTime() - 10 * 60_000);
    for (let i = 0; i < 10; i++) {
      const id = await done(site, { runDate: TODAY, submittedAt: submitted });
      await t.pool.query('UPDATE ai_tracking_runs SET completed_at = $2 WHERE id = $1', [
        id,
        new Date(NOW.getTime() - 60_000),
      ]);
    }
    for (const status of ['pending', 'submitted', 'skipped', 'failed']) {
      await t.run(site.domainId, { runDate: TODAY, status, submittedAt: submitted });
    }
    // 11 of 13 are in (10 done, 1 failed), the skipped run is not counted, 2 left at 1.1 a minute.
    expect(await progress()).toEqual({
      done: 11,
      total: 13,
      eta: { kind: 'minutes', minutes: 2 },
    });
  });

  it('an event that is sent once is stored once, also by a process that did not send it', async () => {
    const site = await newSite();
    const event = { userId: site.userId, eventType: 'ai_snapshot_seen' as const };
    const analytics = await import('../services/analyticsService');
    try {
      await Promise.all([analytics.trackEventOnce(event), analytics.trackEventOnce(event)]);
      analytics.resetEventsSentOnce();
      await analytics.trackEventOnce(event);
      const { rows } = await t.pool.query(
        'SELECT count(*)::int AS n FROM app_events WHERE user_id = $1 AND event_type = $2',
        [site.userId, event.eventType],
      );
      expect(rows[0].n).toBe(1);
    } finally {
      await t.pool.query('DELETE FROM app_events WHERE user_id = $1', [site.userId]);
    }
  });
});
