import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { AiTrackingDb, DB_TESTS, OPEN_TIMEOUT_MS } from './helpers/aiTrackingDb';

/**
 * The SQL of the daily AI tracking cleanup that the mocked suite cannot prove.
 * See helpers/aiTrackingDb.ts for the guard and the lock.
 */
const DAY_MS = 86_400_000;

describe.skipIf(!DB_TESTS)('ai tracking cleanup on a real database', { timeout: 60_000 }, () => {
  const t = new AiTrackingDb('ai-cleanup-db');
  let cleanup: typeof import('../cleanup');

  beforeAll(async () => {
    await t.open();
    cleanup = await import('../cleanup');
  }, OPEN_TIMEOUT_MS);
  afterAll(() => t.close(), 60_000);

  it('deletes the old texts and keeps the young ones, the runs and the sources', async () => {
    const now = new Date();
    const site = await t.site('purge');
    const textOfAge = async (days: number) => {
      const runId = await t.run(site.domainId, { status: 'done' });
      await t.pool.query(
        'INSERT INTO ai_answer_texts (run_id, text, created_at) VALUES ($1, $2, $3)',
        [runId, 'answer', new Date(now.getTime() - days * DAY_MS)],
      );
      return runId;
    };
    const old = await textOfAge(91);
    const young = await textOfAge(89);
    const url = `https://${t.sourceHost}/page`;
    await t.pool.query('INSERT INTO ai_source_urls (url, host) VALUES ($1, $2)', [
      url,
      t.sourceHost,
    ]);
    await t.pool.query(
      `INSERT INTO ai_answer_sources (run_id, position, source_url_id)
       SELECT $1, 1, id FROM ai_source_urls WHERE url = $2`,
      [old, url],
    );

    expect(await cleanup.purgeOldAnswerTexts(now)).toBeGreaterThanOrEqual(1);

    const { rows: texts } = await t.pool.query(
      'SELECT run_id FROM ai_answer_texts WHERE run_id = ANY($1::uuid[])',
      [[old, young]],
    );
    expect(texts).toEqual([{ run_id: young }]);
    expect((await t.row(old)).status).toBe('done');
    const { rows: sources } = await t.pool.query(
      'SELECT position FROM ai_answer_sources WHERE run_id = $1',
      [old],
    );
    expect(sources).toEqual([{ position: 1 }]);
  });

  it('Listen: a post of 91 days ago loses its text, a young post keeps it, old rows go at 27 weeks', async () => {
    const now = new Date('2031-03-12T10:00:00Z');
    const site = await t.site('listen');
    const day = (daysAgo: number) =>
      new Date(now.getTime() - daysAgo * DAY_MS).toISOString().slice(0, 10);
    const post = async (weekStart: string, url: string) =>
      t.pool.query(
        `INSERT INTO ai_listen_posts
           (domain_id, week_start, source, url, community, title, excerpt, top_comments, score)
         VALUES ($1, $2, 'reddit', $3, 'r/crm', 'A title', 'An excerpt', '[{"text":"c","score":2}]', 7)`,
        [site.domainId, weekStart, url],
      );
    const old = 'https://www.reddit.com/r/crm/comments/old1/';
    const young = 'https://www.reddit.com/r/crm/comments/young1/';
    await post(day(91), old);
    await post(day(89), young);

    expect(await cleanup.purgeOldListenText(now)).toBeGreaterThanOrEqual(1);

    const { rows } = await t.pool.query(
      `SELECT url, title, excerpt, top_comments, community, score FROM ai_listen_posts
        WHERE domain_id = $1 ORDER BY url`,
      [site.domainId],
    );
    expect(rows).toEqual([
      {
        url: old,
        title: null,
        excerpt: null,
        top_comments: null,
        community: 'r/crm',
        score: 7,
      },
      {
        url: young,
        title: 'A title',
        excerpt: 'An excerpt',
        top_comments: [{ text: 'c', score: 2 }],
        community: 'r/crm',
        score: 7,
      },
    ]);

    // Rows older than 26 weeks go: a job of 27 weeks, a job of 25 weeks stays.
    const week = '2031-03-10';
    const weeksAgo = (n: number) => day(n * 7 + 2);
    expect(weeksAgo(0)).toBe(week);
    for (const n of [27, 25]) {
      await t.pool.query(
        `INSERT INTO ai_listen_jobs (domain_id, week_start, topics, status)
         VALUES ($1, $2, '{}', 'done')`,
        [site.domainId, weeksAgo(n)],
      );
    }
    await post(weeksAgo(27), 'https://www.reddit.com/r/crm/comments/gone1/');
    await post(weeksAgo(25), 'https://www.reddit.com/r/crm/comments/kept1/');
    await cleanup.purgeOldGapWeeks(now);
    const jobs = await t.pool.query(
      'SELECT week_start::text AS week_start FROM ai_listen_jobs WHERE domain_id = $1',
      [site.domainId],
    );
    expect(jobs.rows).toEqual([{ week_start: weeksAgo(25) }]);
    const left = await t.pool.query(
      'SELECT url FROM ai_listen_posts WHERE domain_id = $1 ORDER BY url',
      [site.domainId],
    );
    expect(left.rows.map((r) => r.url)).toEqual([
      'https://www.reddit.com/r/crm/comments/kept1/',
      old,
      young,
    ]);
  });

  it('reads the size of the database and of 5 tables', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubEnv('DB_SIZE_ALERT_GB', '1000000');
    try {
      await cleanup.checkDatabaseSize();
      expect(warn.mock.calls.flat()).toEqual([
        expect.stringMatching(
          /^\[db-size\] database \d+\.\d\d GB; largest tables: (\w+ \d+\.\d\d GB(, )?){5}$/,
        ),
      ]);
    } finally {
      vi.unstubAllEnvs();
      warn.mockRestore();
    }
  });
});
