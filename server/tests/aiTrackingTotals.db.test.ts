import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { AiTrackingDb, DB_TESTS, OPEN_TIMEOUT_MS, type Site } from './helpers/aiTrackingDb';

/**
 * The SQL of totals.ts that the mocked suite cannot prove. See
 * helpers/aiTrackingDb.ts for the guard and the lock.
 */
const MONDAY = '2001-03-05';
const SUNDAY = '2001-03-11';

describe.skipIf(!DB_TESTS)('ai tracking totals on a real database', { timeout: 60_000 }, () => {
  const t = new AiTrackingDb('ai-totals-db');
  let totals: typeof import('../services/aiTracking/totals');
  let count = 0;

  beforeAll(async () => {
    await t.open();
    totals = await import('../services/aiTracking/totals');
  }, OPEN_TIMEOUT_MS);
  afterEach(() => t.settleRuns());
  afterAll(() => t.close(), 60_000);

  const newSite = () => t.site(`site-${++count}`);
  /** A finished answer. */
  const done = async (
    site: Site,
    o: Parameters<typeof t.run>[1] = {},
    facts: { mentioned?: boolean; aioPresent?: boolean | null; empty?: boolean } = {},
  ) => {
    const id = await t.run(site.domainId, { status: 'done', runDate: MONDAY, ...o });
    await t.pool.query(
      `UPDATE ai_tracking_runs SET mentioned = $2, cited = false, aio_present = $3, empty_answer = $4
       WHERE id = $1`,
      [id, facts.mentioned ?? true, facts.aioPresent ?? null, facts.empty ?? false],
    );
    return id;
  };
  const weekly = async (site: Site) =>
    (
      await t.pool.query(
        `SELECT week_start::text AS week, engine, branded, answers, mentioned, run_days, low_pct, high_pct
         FROM ai_tracking_weekly WHERE domain_id = $1 ORDER BY week_start, branded, engine`,
        [site.domainId],
      )
    ).rows;

  it('stores the groups of the week, without snapshots and other weeks', async () => {
    const site = await newSite();
    await done(site);
    await done(site, { runDate: SUNDAY, engine: 'gemini' }, { mentioned: false });
    await done(site, { kind: 'snapshot' });
    await done(site, { runDate: '2001-03-04' });
    await done(site, { runDate: '2001-03-12' });
    const brandedPrompt = await t.prompt(site.domainId);
    await t.pool.query('UPDATE ai_tracking_prompts SET branded = true WHERE id = $1', [
      brandedPrompt,
    ]);
    await done(site, { promptId: brandedPrompt });

    await totals.recomputeWeek(site.domainId, MONDAY);
    const row = { week: MONDAY, branded: false, answers: 1, run_days: 1, low_pct: null };
    expect(await weekly(site)).toEqual([
      { ...row, engine: 'all', answers: 2, mentioned: 1, run_days: 2, low_pct: 0, high_pct: 100 },
      { ...row, engine: 'chatgpt', mentioned: 1, high_pct: null },
      { ...row, engine: 'gemini', mentioned: 0, high_pct: null },
      { ...row, engine: 'all', branded: true, mentioned: 1, high_pct: null },
      { ...row, engine: 'chatgpt', branded: true, mentioned: 1, high_pct: null },
    ]);
  });

  it('a second call updates the rows and removes the groups that are gone', async () => {
    const site = await newSite();
    const gone = await done(site, { engine: 'gemini' });
    await done(site);
    await totals.recomputeWeek(site.domainId, MONDAY);
    await done(site, { runDate: '2001-03-07' }, { mentioned: false });
    await t.pool.query('DELETE FROM ai_tracking_runs WHERE id = $1', [gone]);
    await totals.recomputeWeek(site.domainId, MONDAY);
    expect((await weekly(site)).map((r) => [r.engine, r.answers, r.mentioned])).toEqual([
      ['all', 2, 1],
      ['chatgpt', 2, 1],
    ]);

    await t.pool.query('DELETE FROM ai_tracking_runs WHERE domain_id = $1', [site.domainId]);
    await totals.recomputeWeek(site.domainId, MONDAY);
    expect(await weekly(site)).toEqual([]);
  });

  it('a caller that waits for another one counts the answers stored in the meantime', async () => {
    const site = await newSite();
    const open = await t.submittedRun(site.domainId, { runDate: MONDAY });
    await done(site);
    await totals.recomputeWeek(site.domainId, MONDAY);
    // Hold the weekly rows: the first caller stops at its upsert, the others wait behind it.
    const holder = await t.pool.connect();
    let results: PromiseSettledResult<void>[];
    try {
      await holder.query('BEGIN');
      await holder.query('SELECT 1 FROM ai_tracking_weekly WHERE domain_id = $1 FOR UPDATE', [
        site.domainId,
      ]);
      const first = totals.recomputeWeek(site.domainId, MONDAY);
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      const others = Array.from({ length: 4 }, () => totals.recomputeWeek(site.domainId, MONDAY));
      const all = Promise.allSettled([first, ...others]);
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      await t.pool.query(
        `UPDATE ai_tracking_runs SET status = 'done', mentioned = false, empty_answer = false WHERE id = $1`,
        [open],
      );
      await holder.query('ROLLBACK');
      results = await all;
    } finally {
      holder.release();
    }
    expect(results.filter((r) => r.status === 'rejected')).toEqual([]);
    expect((await weekly(site))[0]).toMatchObject({ engine: 'all', answers: 2, mentioned: 1 });
  });

  it('a deleted domain is a no-op', async () => {
    const site = await newSite();
    await t.pool.query('DELETE FROM domains WHERE id = $1', [site.domainId]);
    await expect(totals.recomputeWeek(site.domainId, MONDAY)).resolves.toBeUndefined();
  });

  it('lists the given weeks that have a finished track answer', async () => {
    const site = await newSite();
    await done(site);
    await done(site, { runDate: SUNDAY });
    await t.submittedRun(site.domainId, { runDate: '2001-03-12' });
    await done(site, { runDate: '2001-03-19' });
    const snapshotOnly = await newSite();
    await done(snapshotOnly, { kind: 'snapshot' });

    const weeks = await totals.listWeeksWithAnswers([MONDAY, '2001-03-12']);
    const own = weeks.filter((w) => [site.domainId, snapshotOnly.domainId].includes(w.domainId));
    expect(own).toEqual([{ domainId: site.domainId, weekStart: MONDAY }]);
  });
});
