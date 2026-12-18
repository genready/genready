import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { AiTrackingDb, DB_TESTS, OPEN_TIMEOUT_MS } from './helpers/aiTrackingDb';
import { addDays, todayUtc } from '../services/aiTracking/schedule';

/** The 3b tables on a real database: each takes a row, and one open brief per place holds. */
describe.skipIf(!DB_TESTS)('ai gap tables on a real database', { timeout: 60_000 }, () => {
  const t = new AiTrackingDb('ai-gaps-db');

  beforeAll(() => t.open(), OPEN_TIMEOUT_MS);
  afterAll(async () => {
    await t.pool.query(`DELETE FROM ai_gap_places WHERE place_key LIKE 'ai-gaps-db-%'`);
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
});
