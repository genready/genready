import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { AiTrackingDb, DB_TESTS, OPEN_TIMEOUT_MS } from './helpers/aiTrackingDb';

/** The 3d tables on a real database: each takes a row, and the keys hold. */
describe.skipIf(!DB_TESTS)('ai listen tables on a real database', { timeout: 60_000 }, () => {
  const t = new AiTrackingDb('ai-listen-db');

  beforeAll(() => t.open(), OPEN_TIMEOUT_MS);
  afterAll(async () => {
    await t.close();
  }, 60_000);

  it('ai_listen_jobs holds one row per site and week', async () => {
    const site = await t.site('listen-jobs');
    const week = '2001-03-05';
    await t.pool.query(
      `INSERT INTO ai_listen_jobs (domain_id, week_start, topics) VALUES ($1, $2, ARRAY['a', 'b'])`,
      [site.domainId, week],
    );
    const row = (
      await t.pool.query(
        'SELECT status, attempts, snapshots, counts, selection FROM ai_listen_jobs WHERE domain_id = $1',
        [site.domainId],
      )
    ).rows[0];
    expect(row).toEqual({
      status: 'waiting',
      attempts: 0,
      snapshots: [],
      counts: {},
      selection: null,
    });
    await expect(
      t.pool.query(
        `INSERT INTO ai_listen_jobs (domain_id, week_start, topics) VALUES ($1, $2, ARRAY['c'])`,
        [site.domainId, week],
      ),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('ai_listen_posts takes a row and refuses the same url twice in a week', async () => {
    const site = await t.site('listen-posts');
    const week = '2001-03-05';
    const url = 'https://www.reddit.com/r/saas/comments/1abc2d/';
    await t.pool.query(
      `INSERT INTO ai_listen_posts
         (domain_id, week_start, source, url, community, title, excerpt, score, comments, topic, top_comments)
       VALUES ($1, $2, 'reddit', $3, 'saas', 'T', 'E', 12, 3, 'topic', '[{"text":"c"}]'::jsonb)`,
      [site.domainId, week, url],
    );
    const row = (
      await t.pool.query(
        'SELECT cited_answers, source, score FROM ai_listen_posts WHERE domain_id = $1',
        [site.domainId],
      )
    ).rows[0];
    expect(row).toEqual({ cited_answers: 0, source: 'reddit', score: 12 });
    await expect(
      t.pool.query(
        `INSERT INTO ai_listen_posts (domain_id, week_start, source, url) VALUES ($1, $2, 'reddit', $3)`,
        [site.domainId, week, url],
      ),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('ai_gap_weeks.note accepts null and text', async () => {
    const site = await t.site('listen-note');
    const week = '2001-03-05';
    const insert = (key: string, note: string | null) =>
      t.pool.query(
        `INSERT INTO ai_gap_weeks
           (domain_id, week_start, place_key, kind, rank, answers, prompt_ids, example_urls, note)
         VALUES ($1, $2, $3, 'listen_thread', 1, 0, '{}', '{}', $4)`,
        [site.domainId, week, key, note],
      );
    await insert('ai-listen-db-a', null);
    await insert('ai-listen-db-b', 'A short note');
    const rows = (
      await t.pool.query(
        'SELECT place_key, note FROM ai_gap_weeks WHERE domain_id = $1 ORDER BY place_key',
        [site.domainId],
      )
    ).rows;
    expect(rows).toEqual([
      { place_key: 'ai-listen-db-a', note: null },
      { place_key: 'ai-listen-db-b', note: 'A short note' },
    ]);
  });
});
