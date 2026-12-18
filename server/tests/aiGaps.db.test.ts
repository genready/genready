import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { AiTrackingDb, DB_TESTS, OPEN_TIMEOUT_MS } from './helpers/aiTrackingDb';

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
});
