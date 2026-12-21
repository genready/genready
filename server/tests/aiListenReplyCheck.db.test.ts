import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiTrackingDb, DB_TESTS, OPEN_TIMEOUT_MS } from './helpers/aiTrackingDb';
import { FakeBd } from './helpers/listenCollect';

const h = vi.hoisted(() => ({ bd: null as unknown }));
// Prove builds its Bright Data from the env. Here it gets the fake: no call leaves the process.
vi.mock('../services/listen/brightdata', async (original) => ({
  ...(await original<typeof import('../services/listen/brightdata')>()),
  createBrightData: () => h.bd,
}));

// No page of another brief in the database is fetched.
vi.mock('../services/aiGaps/pageText', () => ({
  fetchPage: async () => ({ status: 200, text: 'The text of the page.' }),
  fetchPageForCheck: async () => ({ status: 200, text: 'The text of the page.' }),
}));

/** The async reply check of Prove on a real database: pending stores no row, a later tick reads. */
describe.skipIf(!DB_TESTS)('listen reply check on a real database', { timeout: 120_000 }, () => {
  const t = new AiTrackingDb('ai-listen-reply');
  const day = '2031-05-14';
  const now = new Date(`${day}T10:00:00Z`);
  const later = (minutes: number) => new Date(now.getTime() + minutes * 60_000);
  const POST = 'https://www.reddit.com/r/lrep/comments/1abc2d/a_post/';
  const REPLY = `${POST}kx9z1/`;
  let bd: FakeBd;

  beforeAll(() => t.open(), OPEN_TIMEOUT_MS);
  beforeEach(async () => {
    bd = new FakeBd();
    h.bd = bd;
    for (const [name, value] of Object.entries({
      BRIGHTDATA_API_KEY: 'test-key',
      BRIGHTDATA_SERP_ZONE: 'test-zone',
      LISTEN_ENABLED: '1',
      CLORO_API_KEY: 'test-key',
      AI_TRACKING_ENABLED: '1',
    })) {
      vi.stubEnv(name, value);
    }
    const { resetReplyChecks } = await import('../services/listen/prove');
    resetReplyChecks();
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await t.removeSites();
    await t.pool.query(
      `DELETE FROM ai_spend_daily WHERE day >= '2031-01-01' AND day < '2032-01-01'`,
    );
  });
  afterAll(async () => {
    await t.close();
  }, 60_000);

  async function replyBrief(name: string): Promise<string> {
    const site = await t.site(name, { profileStatus: 'active' });
    const { rows } = await t.pool.query(
      `INSERT INTO ai_briefs
         (domain_id, place_key, kind, prompt_ids, example_urls, content, status, done_at, result_url)
       VALUES ($1, $2, 'listen_thread', '{}', '{}', '{}', 'done', $3, $4) RETURNING id`,
      [site.domainId, 'https://www.reddit.com/r/lrep/comments/1abc2d/', later(-3 * 24 * 60), REPLY],
    );
    return rows[0].id as string;
  }

  const checksOf = async (id: string) =>
    (
      await t.pool.query(
        `SELECT checked_on::text AS day, named, impressions FROM ai_brief_checks WHERE brief_id = $1`,
        [id],
      )
    ).rows;

  const listenCredits = async () =>
    (
      await t.pool.query(
        `SELECT COALESCE(SUM(credits), 0)::int AS n FROM ai_spend_daily WHERE kind = 'listen' AND day = $1`,
        [day],
      )
    ).rows[0].n as number;

  const mine = { post_url: POST, url: REPLY, comment: 'My reply', num_upvotes: 6 };

  it('a pending check stores no row; a later tick of the same day reads it and stores one', async () => {
    const { checkBriefs } = await import('../services/aiGaps/prove');
    const id = await replyBrief('pending');
    bd.state = 'running';
    expect(await checkBriefs(now)).toBe(0);
    expect(bd.count('reddit_comments_url')).toBe(1);
    expect(await checksOf(id)).toEqual([]);

    // Still running on the next tick: no row, no second trigger.
    expect(await checkBriefs(later(1))).toBe(0);
    expect(bd.count('reddit_comments_url')).toBe(1);
    expect(await checksOf(id)).toEqual([]);

    // Ready: the brief is picked again the same day and its row is stored.
    bd.state = 'ready';
    bd.data.reddit_comments_url = [mine];
    expect(await checkBriefs(later(2))).toBe(1);
    expect(await checksOf(id)).toEqual([{ day, named: true, impressions: 6 }]);
    expect(bd.count('reddit_comments_url')).toBe(1);
    expect(await listenCredits()).toBe(1);

    // One check a day: the next tick does nothing.
    await checkBriefs(later(3));
    expect(bd.count('reddit_comments_url')).toBe(1);
  });

  it('a restart forgets the pending check: one new trigger, then the row', async () => {
    const { checkBriefs } = await import('../services/aiGaps/prove');
    const { resetReplyChecks } = await import('../services/listen/prove');
    const id = await replyBrief('restart');
    bd.state = 'running';
    await checkBriefs(now);
    resetReplyChecks();
    await checkBriefs(later(1));
    expect(bd.count('reddit_comments_url')).toBe(2);
    expect(await checksOf(id)).toEqual([]);
    bd.state = 'ready';
    bd.data.reddit_comments_url = [mine];
    await checkBriefs(later(2));
    expect(await checksOf(id)).toEqual([{ day, named: true, impressions: 6 }]);
  });
});
