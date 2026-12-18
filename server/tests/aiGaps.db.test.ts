import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { AiTrackingDb, DB_TESTS, OPEN_TIMEOUT_MS } from './helpers/aiTrackingDb';
import { addDays, todayUtc } from '../services/aiTracking/schedule';
import { weekStartOf } from '../services/aiTracking/analysis';
import type { TrackingLlm } from '../services/aiTracking/llm';

/** The 3b tables on a real database: each takes a row, and one open brief per place holds. */
describe.skipIf(!DB_TESTS)('ai gap tables on a real database', { timeout: 60_000 }, () => {
  const t = new AiTrackingDb('ai-gaps-db');

  beforeAll(() => t.open(), OPEN_TIMEOUT_MS);
  afterAll(async () => {
    await t.pool.query(
      `DELETE FROM ai_gap_places WHERE place_key LIKE 'ai-gaps-db-%' OR place_key LIKE $1`,
      [`https://${t.sourceHost}/%`],
    );
    await t.close();
  }, 60_000);

  it('the 3b tables exist with their keys', async () => {
    const site = await t.site('tables');
    const key = `ai-gaps-db-${site.hostname}`;
    const week = '2001-03-05';

    await t.pool.query(
      `INSERT INTO ai_gap_places (place_key, kind_model, model_reason, checked_at)
       VALUES ($1, 'article', 'a list page', NOW())`,
      [key],
    );
    await t.pool.query(
      `INSERT INTO ai_gap_builds (domain_id, week_start, built_at, places)
       VALUES ($1, $2, NOW(), 1)`,
      [site.domainId, week],
    );
    await t.pool.query(
      `INSERT INTO ai_gap_weeks
         (domain_id, week_start, place_key, kind, rank, answers, prompt_ids, example_urls, title)
       VALUES ($1, $2, $3, 'article', 1, 7, ARRAY[gen_random_uuid()], ARRAY['https://a.example/x'], 'T')`,
      [site.domainId, week, key],
    );
    const briefId = (
      await t.pool.query(
        `INSERT INTO ai_briefs (domain_id, place_key, kind, prompt_ids, example_urls, content)
         VALUES ($1, $2, 'article', '{}', '{}', '{"kind":"article"}') RETURNING id`,
        [site.domainId, key],
      )
    ).rows[0].id as string;
    await t.pool.query(
      `INSERT INTO ai_brief_checks (brief_id, checked_on, named, http_status, impressions)
       VALUES ($1, '2001-03-12', NULL, 200, 3)`,
      [briefId],
    );

    const place = (await t.pool.query('SELECT * FROM ai_gap_places WHERE place_key = $1', [key]))
      .rows[0];
    expect(place.kind_model).toBe('article');
    const weekRow = (
      await t.pool.query('SELECT answers, rank, title FROM ai_gap_weeks WHERE domain_id = $1', [
        site.domainId,
      ])
    ).rows[0];
    expect(weekRow).toEqual({ answers: 7, rank: 1, title: 'T' });
    const build = (
      await t.pool.query('SELECT places FROM ai_gap_builds WHERE domain_id = $1', [site.domainId])
    ).rows[0];
    expect(build.places).toBe(1);
    const brief = (await t.pool.query('SELECT status FROM ai_briefs WHERE id = $1', [briefId]))
      .rows[0];
    expect(brief.status).toBe('open');
    const check = (
      await t.pool.query('SELECT named, impressions FROM ai_brief_checks WHERE brief_id = $1', [
        briefId,
      ])
    ).rows[0];
    expect(check).toEqual({ named: null, impressions: 3 });

    await expect(
      t.pool.query(
        `INSERT INTO ai_briefs (domain_id, place_key, kind, prompt_ids, example_urls, content)
         VALUES ($1, $2, 'article', '{}', '{}', '{}')`,
        [site.domainId, key],
      ),
    ).rejects.toMatchObject({ code: '23505' });

    // A dismissed brief frees the place for a new one.
    await t.pool.query(`UPDATE ai_briefs SET status = 'dismissed' WHERE id = $1`, [briefId]);
    await t.pool.query(
      `INSERT INTO ai_briefs (domain_id, place_key, kind, prompt_ids, example_urls, content)
       VALUES ($1, $2, 'article', '{}', '{}', '{}')`,
      [site.domainId, key],
    );
  });

  it('readCitedRows reads 28 days of done, non-branded track runs', async () => {
    const { readCitedRows } = await import('../services/aiGaps/candidates');
    const now = new Date('2026-12-18T10:00:00Z');
    const today = todayUtc(now);
    const site = await t.site('cited');
    const answered = (runDate: string, o: { branded?: boolean; kind?: string; status?: string }) =>
      t.citedRun(site.domainId, `${runDate}-${o.branded ? 'b' : 'n'}-${o.kind}-${o.status}`, {
        runDate,
        ...o,
      });

    await answered(addDays(today, -27), { kind: 'track', status: 'done' });
    await answered(addDays(today, -28), { kind: 'track', status: 'done' });
    await answered(addDays(today, -1), { kind: 'track', status: 'done', branded: true });
    await answered(addDays(today, -1), { kind: 'snapshot', status: 'done' });
    await answered(addDays(today, -1), { kind: 'track', status: 'failed' });
    // An answer that names the brand is still read (the grouping counts it apart).
    const namedRun = await t.citedRun(site.domainId, 'named', {
      runDate: addDays(today, -2),
      mentioned: true,
    });
    // One run that cites one URL at 2 positions comes back once.
    const twiceRun = await t.citedRun(site.domainId, 'twice', {
      runDate: addDays(today, -3),
      extraPosition: true,
    });

    const rows = await readCitedRows(site.domainId, now);
    const byUrl = (slug: string) => `https://${t.sourceHost}/${slug}`;
    expect(rows.map((r) => r.url).sort()).toEqual(
      [byUrl(`${addDays(today, -27)}-n-track-done`), byUrl('named'), byUrl('twice')].sort(),
    );
    expect(rows.filter((r) => r.runId === twiceRun)).toHaveLength(1);
    expect(rows.find((r) => r.runId === namedRun)).toMatchObject({
      mentioned: true,
      runDate: addDays(today, -2),
    });
    expect(rows.find((r) => r.url === byUrl(`${addDays(today, -27)}-n-track-done`))).toEqual({
      url: byUrl(`${addDays(today, -27)}-n-track-done`),
      host: t.sourceHost,
      label: 'label',
      runId: expect.any(String),
      promptId: expect.any(String),
      mentioned: false,
      runDate: addDays(today, -27),
    });
  });

  it('readAnswerFacts returns null text for a run without a stored text', async () => {
    const { readAnswerFacts } = await import('../services/aiGaps/candidates');
    const site = await t.site('facts');
    const withText = await t.citedRun(site.domainId, 'facts-a', { runDate: '2026-12-01' });
    const noText = await t.citedRun(site.domainId, 'facts-b', {
      runDate: '2026-12-01',
      text: null,
      entities: ['Beta'],
    });
    const facts = await readAnswerFacts([withText, noText]);
    expect(facts.get(withText)).toEqual({ text: 'the answer text', entities: ['Acme'] });
    expect(facts.get(noText)).toEqual({ text: null, entities: ['Beta'] });
    expect((await readAnswerFacts([])).size).toBe(0);
  });
  describe('the weekly build', () => {
    const now = new Date('2026-12-18T10:00:00Z');
    const today = todayUtc(now);
    const week = weekStartOf(now);
    const active = { profileStatus: 'active' };

    /** An active site with one done run of yesterday. */
    async function dueSite(name: string, o: { plan?: string; profileStatus?: string } = {}) {
      const site = await t.site(name, { profileStatus: 'active', ...o });
      await t.citedRun(site.domainId, `${name}-seed`, { runDate: addDays(today, -1) });
      return site;
    }

    it('sitesDue skips a site with open runs and a site built this week', async () => {
      const { sitesDue } = await import('../services/aiGaps/build');
      const due = await dueSite('due');
      const open = await dueSite('open');
      await t.run(open.domainId, { status: 'submitted', runDate: addDays(today, -40) });
      const built = await dueSite('built');
      await t.pool.query(
        'INSERT INTO ai_gap_builds (domain_id, week_start, built_at, places) VALUES ($1, $2, NOW(), 0)',
        [built.domainId, week],
      );
      const draft = await dueSite('draft', { profileStatus: 'draft' });
      const free = await dueSite('free', { plan: 'free' });
      const old = await t.site('old', active);
      await t.citedRun(old.domainId, 'old-seed', { runDate: addDays(today, -28) });
      const noRun = await t.site('norun', active);
      // An open run of kind snapshot does not block, and a failed run does not count as done.
      const snap = await dueSite('snap');
      await t.run(snap.domainId, { kind: 'snapshot', status: 'pending' });
      // The last build was last week: the site is due, after the sites that were never built.
      const waited = await dueSite('waited');
      await t.pool.query(
        `INSERT INTO ai_gap_builds (domain_id, week_start, built_at, places)
         VALUES ($1, $2, '2026-12-08T04:00:00Z', 0)`,
        [waited.domainId, addDays(week, -7)],
      );

      const ids = (await sitesDue(now, 10_000)).map((site) => site.domainId);
      const ours = [due, snap, waited].map((site) => site.domainId);
      expect(ids.filter((id) => ours.includes(id))).toEqual(
        [due.domainId, snap.domainId].sort().concat(waited.domainId),
      );
      for (const skipped of [open, built, draft, free, old, noRun]) {
        expect(ids).not.toContain(skipped.domainId);
      }
      expect((await sitesDue(now, 1)).length).toBe(1);
      await t.settleRuns();
    });

    it('buildWeek replaces the rows of the week', async () => {
      const { buildWeek } = await import('../services/aiGaps/build');
      const site = await t.site('build', active);
      await t.citedRun(site.domainId, 'build-a', { runDate: addDays(today, -1) });
      await t.citedRun(site.domainId, 'build-b', { runDate: addDays(today, -2) });
      await t.citedRun(site.domainId, 'build-b', { runDate: addDays(today, -3) });
      const keyOf = (slug: string) => `https://${t.sourceHost}/${slug}`;
      const insertWeek = (weekStart: string, key: string) =>
        t.pool.query(
          `INSERT INTO ai_gap_weeks
             (domain_id, week_start, place_key, kind, rank, answers, prompt_ids, example_urls)
           VALUES ($1, $2, $3, 'article', 1, 1, '{}', '{}')`,
          [site.domainId, weekStart, key],
        );
      await insertWeek(week, 'https://stale.example/old');
      await insertWeek(addDays(week, -7), 'https://last-week.example/kept');
      const rowsOf = async (weekStart: string) =>
        (
          await t.pool.query(
            `SELECT place_key, kind, rank, answers, cardinality(prompt_ids) AS prompts, example_urls, title
               FROM ai_gap_weeks WHERE domain_id = $1 AND week_start = $2 ORDER BY rank`,
            [site.domainId, weekStart],
          )
        ).rows;

      await expect(buildWeek(site.domainId, site.hostname, null, now)).resolves.toBe(2);

      const rows = await rowsOf(week);
      // build-b has 2 answers of 2 prompts, build-a 1 answer of 1 prompt.
      expect(rows).toEqual([
        {
          place_key: keyOf('build-b'),
          kind: 'article',
          rank: 1,
          answers: 2,
          prompts: 2,
          example_urls: [keyOf('build-b')],
          title: 'label',
        },
        {
          place_key: keyOf('build-a'),
          kind: 'article',
          rank: 2,
          answers: 1,
          prompts: 1,
          example_urls: [keyOf('build-a')],
          title: 'label',
        },
      ]);
      expect((await rowsOf(addDays(week, -7))).map((r) => r.place_key)).toEqual([
        'https://last-week.example/kept',
      ]);
      const build = async () =>
        (
          await t.pool.query(
            'SELECT places, built_at FROM ai_gap_builds WHERE domain_id = $1 AND week_start = $2',
            [site.domainId, week],
          )
        ).rows[0];
      expect((await build()).places).toBe(2);

      // The second build uses the model: one place is not a gap, and the check is stored.
      const llm: TrackingLlm = {
        complete: async () =>
          JSON.stringify({
            places: [
              { placeKey: keyOf('build-a'), kind: 'not_a_gap', reason: 'a login page' },
              { placeKey: keyOf('build-b'), kind: 'own_site', reason: 'the brand' },
            ],
          }),
      };
      await expect(
        buildWeek(site.domainId, site.hostname, llm, new Date(now.getTime() + 1000)),
      ).resolves.toBe(1);
      expect((await rowsOf(week)).map((r) => [r.place_key, r.kind])).toEqual([
        [keyOf('build-b'), 'own_site'],
      ]);
      expect((await build()).places).toBe(1);
      const checks = (
        await t.pool.query(
          'SELECT place_key, kind_model, model_reason FROM ai_gap_places WHERE place_key LIKE $1',
          [`https://${t.sourceHost}/build-%`],
        )
      ).rows;
      // own_site is never stored.
      expect(checks).toEqual([
        { place_key: keyOf('build-a'), kind_model: 'not_a_gap', model_reason: 'a login page' },
      ]);
    });

    it('purgeOldGapWeeks deletes lists and builds older than 26 weeks', async () => {
      const cleanup = await import('../cleanup');
      const site = await t.site('purge');
      const oldWeek = addDays(week, -26 * 7 - 7);
      const keptWeek = addDays(week, -26 * 7);
      for (const weekStart of [oldWeek, keptWeek]) {
        await t.pool.query(
          `INSERT INTO ai_gap_weeks
             (domain_id, week_start, place_key, kind, rank, answers, prompt_ids, example_urls)
           VALUES ($1, $2, 'https://purge.example/x', 'article', 1, 1, '{}', '{}')`,
          [site.domainId, weekStart],
        );
        await t.pool.query(
          'INSERT INTO ai_gap_builds (domain_id, week_start, built_at, places) VALUES ($1, $2, NOW(), 1)',
          [site.domainId, weekStart],
        );
      }
      expect(await cleanup.purgeOldGapWeeks(now)).toBeGreaterThanOrEqual(2);
      for (const table of ['ai_gap_weeks', 'ai_gap_builds']) {
        const { rows } = await t.pool.query(
          `SELECT week_start::text AS week_start FROM ${table} WHERE domain_id = $1`,
          [site.domainId],
        );
        expect(rows).toEqual([{ week_start: keptWeek }]);
      }
    });
  });
});
