import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AiTrackingDb, DB_TESTS, OPEN_TIMEOUT_MS } from './helpers/aiTrackingDb';
import { VendorError } from '../services/aiTracking/vendors/types';
import type { BrightData, DatasetCall } from '../services/listen/brightdata';
import type { TrackingLlm } from '../services/aiTracking/llm';
import { sendOpsAlert } from '../services/opsAlert';

vi.mock('../services/opsAlert', () => ({ sendOpsAlert: vi.fn().mockResolvedValue(undefined) }));

/** A Bright Data that lives in memory. Only the comments dataset is used here. */
class FakeBd implements BrightData {
  triggers: { dataset: DatasetCall; inputs: Record<string, unknown>[] }[] = [];
  downloadCalls: string[] = [];
  state: 'running' | 'ready' | 'failed' = 'ready';
  /** The state of one snapshot, before `state`. */
  stateOf = new Map<string, 'running' | 'ready' | 'failed'>();
  comments: unknown = [];
  failTrigger: VendorError | null = null;
  failDownload: VendorError | null = null;

  trigger(dataset: DatasetCall, inputs: Record<string, unknown>[]): Promise<string> {
    if (this.failTrigger) return Promise.reject(this.failTrigger);
    this.triggers.push({ dataset, inputs });
    return Promise.resolve(`snap-${this.triggers.length}`);
  }
  progress(id: string): Promise<'running' | 'ready' | 'failed'> {
    return Promise.resolve(this.stateOf.get(id) ?? this.state);
  }
  download(id: string): Promise<unknown> {
    this.downloadCalls.push(id);
    if (this.failDownload) return Promise.reject(this.failDownload);
    return Promise.resolve(this.comments);
  }
  serp(): Promise<unknown> {
    return Promise.reject(new Error('serp is not used'));
  }
}

describe.skipIf(!DB_TESTS)(
  'listen select and comments on a real database',
  { timeout: 120_000 },
  () => {
    const t = new AiTrackingDb('ai-listen-select');
    const week = '2031-04-07';
    const earlierWeek = '2031-03-31';
    const now = new Date(`${week}T10:00:00Z`);
    const thread = (id: string) => `https://www.reddit.com/r/lsel/comments/${id}/`;
    const xPost = 'https://x.com/someone/status/12345';

    // Loaded here, not at the top: the comments module opens the database pool on import.
    let COMMENTS_INPUT_LIMITS: (typeof import('../services/listen/comments'))['COMMENTS_INPUT_LIMITS'];

    beforeAll(async () => {
      ({ COMMENTS_INPUT_LIMITS } = await import('../services/listen/comments'));
      await t.open();
    }, OPEN_TIMEOUT_MS);
    afterEach(async () => {
      const { resetListenPause } = await import('../services/listen/pause');
      resetListenPause();
      vi.mocked(sendOpsAlert).mockClear();
      await t.removeSites();
      await t.pool.query(
        `DELETE FROM ai_spend_daily WHERE day >= '2031-01-01' AND day < '2032-01-01'`,
      );
    });
    afterAll(async () => {
      await t.close();
    }, 60_000);

    const STORED_REF = { call: 'reddit_posts_url', snapshotId: 'p-1', state: 'stored' };

    /** A collecting job whose posts are stored. */
    async function collectingJob(
      domainId: string,
      refs: unknown[] = [STORED_REF],
      posts: {
        url: string;
        source?: string;
        cited?: number;
        score?: number;
        comments?: number | null;
        postedAt?: Date | null;
      }[] = [],
    ) {
      await t.pool.query(
        `INSERT INTO ai_listen_jobs (domain_id, week_start, topics, status, snapshots, created_at)
       VALUES ($1, $2, '{crm tools}', 'collecting', $3::jsonb, $4)`,
        [domainId, week, JSON.stringify(refs), now],
      );
      for (const p of posts) {
        await t.pool.query(
          `INSERT INTO ai_listen_posts
           (domain_id, week_start, source, url, cited_answers, community, title, excerpt, score, comments,
            topic, posted_at)
         VALUES ($1, $2, $3, $4, $5, 'lsel', 'A title', 'An excerpt', $6, $7, 'crm tools', $8)`,
          [
            domainId,
            week,
            p.source ?? 'reddit',
            p.url,
            p.cited ?? 0,
            p.score ?? 10,
            p.comments === undefined ? 4 : p.comments,
            p.postedAt ?? null,
          ],
        );
      }
    }

    async function jobOf(domainId: string) {
      const { rows } = await t.pool.query(
        `SELECT status, error, snapshots, counts, selection, lease_until FROM ai_listen_jobs
        WHERE domain_id = $1`,
        [domainId],
      );
      return rows[0];
    }

    async function commentsOf(domainId: string, url: string) {
      const { rows } = await t.pool.query(
        `SELECT top_comments FROM ai_listen_posts WHERE domain_id = $1 AND url = $2`,
        [domainId, url],
      );
      return rows[0].top_comments;
    }

    async function credits(kind: string): Promise<number> {
      const { rows } = await t.pool.query(
        `SELECT COALESCE(SUM(credits), 0)::int AS n FROM ai_spend_daily WHERE kind = $1 AND day = $2`,
        [kind, week],
      );
      return rows[0].n;
    }

    /** A model that gives the same answer every time and keeps the request. */
    function stubLlm(answer: unknown): TrackingLlm & { requests: string[] } {
      const requests: string[] = [];
      return {
        requests,
        complete: async (_instructions: string, input: string) => {
          requests.push(input);
          return JSON.stringify(answer);
        },
      };
    }

    const comment = (post: string, text: string, score: number | null) => ({
      post_url: `${post}some_slug/`,
      comment: text,
      num_upvotes: score,
      user_posted: 'someone-secret',
    });

    async function modules() {
      return import('../services/listen/comments');
    }

    it('selects, triggers the comments once, then stores the top 5 and ends done', async () => {
      const { finishCollectedJobs } = await modules();
      const site = await t.site('happy', { profileStatus: 'active' });
      await collectingJob(
        site.domainId,
        [STORED_REF],
        [
          { url: thread('aaa111'), cited: 2 },
          { url: thread('bbb222') },
          { url: thread('ccc333') },
          { url: xPost, source: 'x' },
        ],
      );
      const llm = stubLlm({
        threads: [
          { url: thread('aaa111'), fit: 'Fit A', promptIds: [] },
          { url: xPost, fit: 'Fit X', promptIds: [] },
          { url: thread('zzz999'), fit: 'Unknown', promptIds: [] },
        ],
        topics: [],
      });
      const bd = new FakeBd();

      expect(await finishCollectedJobs(bd, llm, now)).toBe(0);
      expect(llm.requests).toHaveLength(1);
      // No author name, and the model reads the posts in a data tag.
      expect(llm.requests[0]).toMatch(/^<listen_data>/);
      expect(bd.triggers).toEqual([
        {
          dataset: 'reddit_comments_url',
          inputs: [{ url: thread('aaa111'), days_back: 3650, ...COMMENTS_INPUT_LIMITS }],
        },
      ]);
      let job = await jobOf(site.domainId);
      expect(job.status).toBe('collecting');
      expect(job.lease_until).toBeNull();
      expect(job.selection.threads).toEqual([
        { url: thread('aaa111'), fit: 'Fit A', promptIds: [], cited: true },
        { url: xPost, fit: 'Fit X', promptIds: [], cited: false },
      ]);
      expect(job.snapshots).toContainEqual({
        call: 'reddit_comments_url',
        snapshotId: 'snap-1',
        state: 'running',
        urls: [thread('aaa111')],
      });

      // A second tick does not call the model or Bright Data again while the snapshot runs.
      bd.state = 'running';
      expect(await finishCollectedJobs(bd, llm, now)).toBe(0);
      // No progress: the job steps aside for 5 minutes.
      expect(new Date((await jobOf(site.domainId)).lease_until).getTime()).toBe(
        now.getTime() + 5 * 60_000,
      );
      const later = new Date(now.getTime() + 6 * 60_000);
      expect(llm.requests).toHaveLength(1);
      expect(bd.triggers).toHaveLength(1);
      expect(bd.downloadCalls).toEqual([]);

      bd.state = 'ready';
      bd.comments = [
        comment(thread('aaa111'), 'low', 1),
        comment(thread('aaa111'), 'x'.repeat(900), 50),
        comment(thread('aaa111'), 'c30', 30),
        comment(thread('aaa111'), 'c20', 20),
        comment(thread('aaa111'), 'c10', 10),
        comment(thread('aaa111'), 'c5', 5),
        comment(thread('aaa111'), 'c2', 2),
        comment(thread('bbb222'), 'not selected', 99),
        { post_url: 'not a url', comment: 'bad', num_upvotes: 3 },
      ];
      expect(await finishCollectedJobs(bd, llm, later)).toBe(1);
      job = await jobOf(site.domainId);
      expect(job.status).toBe('done');
      expect(job.error).toBeNull();
      expect(job.selection.threads).toHaveLength(2);
      const top = await commentsOf(site.domainId, thread('aaa111'));
      expect(top.map((c: { score: number }) => c.score)).toEqual([50, 30, 20, 10, 5]);
      expect(top[0].text).toHaveLength(500);
      for (const c of top) expect(Object.keys(c).sort()).toEqual(['score', 'text']);
      expect(JSON.stringify(top)).not.toContain('someone-secret');
      expect(await commentsOf(site.domainId, thread('bbb222'))).toBeNull();
      expect(await credits('listen')).toBe(9);
      expect(COMMENTS_INPUT_LIMITS).toEqual({ comment_limit: 25, load_all_replies: false });
      // A done job is not read again.
      expect(await finishCollectedJobs(bd, llm, later)).toBe(0);
      expect(llm.requests).toHaveLength(1);
    });

    it('3 older jobs whose comments stay running do not stall a newer ready job', async () => {
      const { finishCollectedJobs } = await modules();
      const bd = new FakeBd();
      const selection = {
        threads: [{ url: thread('aaa111'), fit: 'F', promptIds: [], cited: false }],
        topics: [],
      };
      const older: string[] = [];
      for (let i = 0; i < 3; i++) {
        const site = await t.site(`slow${i}`, { profileStatus: 'active' });
        await t.pool.query(
          `INSERT INTO ai_listen_jobs (domain_id, week_start, topics, status, snapshots, selection, created_at)
           VALUES ($1, $2, '{crm tools}', 'collecting', $3::jsonb, $4::jsonb, $5)`,
          [
            site.domainId,
            week,
            JSON.stringify([
              STORED_REF,
              { call: 'reddit_comments_url', snapshotId: `slow-${i}`, state: 'running' },
            ]),
            JSON.stringify(selection),
            new Date(now.getTime() - 3_600_000),
          ],
        );
        bd.stateOf.set(`slow-${i}`, 'running');
        older.push(site.domainId);
      }
      const newer = await t.site('fast', { profileStatus: 'active' });
      await collectingJob(newer.domainId, [STORED_REF], []);
      await finishCollectedJobs(bd, null, now);
      await finishCollectedJobs(bd, null, new Date(now.getTime() + 2 * 60_000));
      expect((await jobOf(newer.domainId)).status).toBe('done');
      for (const id of older) {
        const job = await jobOf(id);
        expect(job.status).toBe('collecting');
        expect(new Date(job.lease_until).getTime()).toBe(now.getTime() + 5 * 60_000);
      }
    });

    it('waits while a post ref still runs, and treats a failed ref as done', async () => {
      const { finishCollectedJobs } = await modules();
      const running = await t.site('running', { profileStatus: 'active' });
      const failed = await t.site('failedref', { profileStatus: 'active' });
      await collectingJob(running.domainId, [
        STORED_REF,
        { call: 'reddit_posts_url', snapshotId: 'p-2', state: 'running' },
      ]);
      await collectingJob(failed.domainId, [
        STORED_REF,
        { call: 'reddit_posts_url', snapshotId: 'p-2', state: 'failed' },
        { call: 'serp', snapshotId: null, state: 'failed', keyword: 'crm tools' },
      ]);
      const llm = stubLlm({ threads: [], topics: [] });
      const bd = new FakeBd();
      await finishCollectedJobs(bd, llm, now);
      expect((await jobOf(running.domainId)).selection).toBeNull();
      expect((await jobOf(running.domainId)).lease_until).toBeNull();
      expect((await jobOf(failed.domainId)).status).toBe('done');
      expect(llm.requests).toHaveLength(0);
    });

    it('ends done with an empty selection when the model throws, and calls Bright Data never', async () => {
      const { finishCollectedJobs } = await modules();
      const site = await t.site('throws', { profileStatus: 'active' });
      await collectingJob(site.domainId, [STORED_REF], [{ url: thread('aaa111') }]);
      const llm: TrackingLlm = {
        complete: () => Promise.reject(new Error('model down')),
      };
      const bd = new FakeBd();
      expect(await finishCollectedJobs(bd, llm, now)).toBe(1);
      const job = await jobOf(site.domainId);
      expect(job.status).toBe('done');
      expect(job.selection).toEqual({ threads: [], topics: [] });
      expect(bd.triggers).toHaveLength(0);
    });

    it('ends done without a model, and with a thread of X only', async () => {
      const { finishCollectedJobs } = await modules();
      const none = await t.site('nollm', { profileStatus: 'active' });
      const xOnly = await t.site('xonly', { profileStatus: 'active' });
      await collectingJob(none.domainId, [STORED_REF], [{ url: thread('aaa111') }]);
      await collectingJob(xOnly.domainId, [STORED_REF], [{ url: xPost, source: 'x' }]);
      const bd = new FakeBd();
      expect(await finishCollectedJobs(bd, null, now)).toBe(2);
      expect((await jobOf(none.domainId)).selection).toEqual({ threads: [], topics: [] });
      const llm = stubLlm({ threads: [{ url: xPost, fit: 'Fit', promptIds: [] }], topics: [] });
      await t.pool.query(
        `UPDATE ai_listen_jobs SET status = 'collecting', selection = NULL WHERE domain_id = $1`,
        [xOnly.domainId],
      );
      expect(await finishCollectedJobs(bd, llm, now)).toBe(1);
      expect((await jobOf(xOnly.domainId)).status).toBe('done');
      expect(bd.triggers).toHaveLength(0);
    });

    it('ends done when the comments snapshot fails, and when its trigger fails', async () => {
      const { finishCollectedJobs } = await modules();
      const a = await t.site('snapfail', { profileStatus: 'active' });
      const b = await t.site('trigfail', { profileStatus: 'active' });
      await collectingJob(a.domainId, [STORED_REF], [{ url: thread('aaa111') }]);
      const answer = (url: string) => ({
        threads: [{ url, fit: 'Fit', promptIds: [] }],
        topics: [],
      });
      const bd = new FakeBd();
      await finishCollectedJobs(bd, stubLlm(answer(thread('aaa111'))), now);
      bd.state = 'failed';
      expect(await finishCollectedJobs(bd, null, now)).toBe(1);
      let job = await jobOf(a.domainId);
      expect(job.status).toBe('done');
      expect(job.selection.threads).toHaveLength(1);
      expect(
        job.snapshots.find((r: { call: string }) => r.call === 'reddit_comments_url').state,
      ).toBe('failed');
      expect(await commentsOf(a.domainId, thread('aaa111'))).toBeNull();

      await collectingJob(b.domainId, [STORED_REF], [{ url: thread('bbb222') }]);
      bd.failTrigger = new VendorError('other', 'bad request');
      expect(await finishCollectedJobs(bd, stubLlm(answer(thread('bbb222'))), now)).toBe(1);
      job = await jobOf(b.domainId);
      expect(job.status).toBe('done');
      expect(job.snapshots.find((r: { call: string }) => r.call === 'reddit_comments_url')).toEqual(
        {
          call: 'reddit_comments_url',
          snapshotId: null,
          state: 'failed',
        },
      );
    });

    it('counts 25 records for each asked thread when the comments answer cannot be read', async () => {
      const { finishCollectedJobs } = await modules();
      const site = await t.site('cmparse', { profileStatus: 'active' });
      await collectingJob(
        site.domainId,
        [STORED_REF],
        [{ url: thread('aaa111') }, { url: thread('bbb222') }],
      );
      const bd = new FakeBd();
      await finishCollectedJobs(bd, pick(thread('aaa111'), thread('bbb222')), now);
      bd.failDownload = new VendorError('other', 'brightdata download unparseable_response');
      await finishCollectedJobs(bd, null, new Date(now.getTime() + 6 * 60_000));
      expect(await credits('listen')).toBe(50);
    });

    it('counts 25 records for each asked thread when the comments trigger answer cannot be read', async () => {
      const { finishCollectedJobs } = await modules();
      const site = await t.site('cmtrigparse', { profileStatus: 'active' });
      await collectingJob(
        site.domainId,
        [STORED_REF],
        [{ url: thread('aaa111') }, { url: thread('bbb222') }],
      );
      const bd = new FakeBd();
      bd.failTrigger = new VendorError('other', 'brightdata trigger unparseable_response');
      await finishCollectedJobs(bd, pick(thread('aaa111'), thread('bbb222')), now);
      const job = await jobOf(site.domainId);
      expect(
        job.snapshots.find((r: { call: string }) => r.call === 'reddit_comments_url').state,
      ).toBe('failed');
      expect(await credits('listen')).toBe(50);
    });

    it('keeps the ref running when the download is not ready, and defers the job', async () => {
      const { finishCollectedJobs } = await modules();
      const site = await t.site('notready', { profileStatus: 'active' });
      await collectingJob(site.domainId, [STORED_REF], [{ url: thread('aaa111') }]);
      const bd = new FakeBd();
      const llm = stubLlm({
        threads: [{ url: thread('aaa111'), fit: 'Fit', promptIds: [] }],
        topics: [],
      });
      await finishCollectedJobs(bd, llm, now);
      bd.failDownload = new VendorError('unavailable', 'not ready (202)');
      expect(await finishCollectedJobs(bd, llm, now)).toBe(0);
      const job = await jobOf(site.domainId);
      expect(job.status).toBe('collecting');
      // No progress: the job steps aside for 5 minutes.
      expect(new Date(job.lease_until).getTime()).toBe(now.getTime() + 5 * 60_000);
      expect(
        job.snapshots.find((r: { call: string }) => r.call === 'reddit_comments_url').state,
      ).toBe('running');
      bd.failDownload = null;
      bd.comments = [comment(thread('aaa111'), 'hello', 3)];
      expect(await finishCollectedJobs(bd, llm, new Date(now.getTime() + 6 * 60_000))).toBe(1);
      expect(await commentsOf(site.domainId, thread('aaa111'))).toEqual([
        { text: 'hello', score: 3 },
      ]);
    });

    it('pauses Listen with one alert when Bright Data rejects the key, and keeps the selections', async () => {
      const { finishCollectedJobs } = await modules();
      const { listenPaused } = await import('../services/listen/pause');
      const a = await t.site('auth-a', { profileStatus: 'active' });
      const b = await t.site('auth-b', { profileStatus: 'active' });
      for (const s of [a, b])
        await collectingJob(s.domainId, [STORED_REF], [{ url: thread('aaa111') }]);
      const llm = stubLlm({
        threads: [{ url: thread('aaa111'), fit: 'Fit', promptIds: [] }],
        topics: [],
      });
      const bd = new FakeBd();
      bd.failTrigger = new VendorError('auth', 'rejected');
      expect(await finishCollectedJobs(bd, llm, now)).toBe(0);
      expect(listenPaused(now)).toBe(true);
      expect(sendOpsAlert).toHaveBeenCalledTimes(1);
      expect(bd.triggers).toHaveLength(0);
      for (const s of [a, b]) {
        const job = await jobOf(s.domainId);
        expect(job.status).toBe('collecting');
        expect(job.lease_until).toBeNull();
        expect(job.selection.threads).toHaveLength(1);
        expect(job.snapshots).toHaveLength(1);
      }
    });

    it('does not trigger the comments when the month is at the cap, and ends done with the cards', async () => {
      const { finishCollectedJobs } = await modules();
      const site = await t.site('capped', { profileStatus: 'active' });
      await collectingJob(site.domainId, [STORED_REF], [{ url: thread('aaa111') }]);
      // 50 USD at 1.5 USD per 1000 records is 33,334 records: the month is over the cap.
      await t.pool.query(
        `INSERT INTO ai_spend_daily (day, kind, credits) VALUES ($1, 'listen', 40000)
       ON CONFLICT (day, kind) DO UPDATE SET credits = EXCLUDED.credits`,
        [week],
      );
      const llm = stubLlm({
        threads: [{ url: thread('aaa111'), fit: 'Fit', promptIds: [] }],
        topics: [],
      });
      const bd = new FakeBd();
      expect(await finishCollectedJobs(bd, llm, now)).toBe(1);
      expect(bd.triggers).toHaveLength(0);
      const job = await jobOf(site.domainId);
      expect(job.status).toBe('done');
      expect(job.selection.threads).toHaveLength(1);
      expect(job.snapshots).toContainEqual({
        call: 'reddit_comments_url',
        snapshotId: null,
        state: 'failed',
      });
      expect(job.counts.commentsCapped).toBe(true);
      expect(await commentsOf(site.domainId, thread('aaa111'))).toBeNull();
    });

    const pick = (...urls: string[]) =>
      stubLlm({ threads: urls.map((url) => ({ url, fit: 'Fit', promptIds: [] })), topics: [] });

    it('estimates each thread at 25 records now that the limit is confirmed', async () => {
      const { finishCollectedJobs } = await modules();
      const site = await t.site('bigcount', { profileStatus: 'active' });
      await collectingJob(site.domainId, [STORED_REF], [{ url: thread('aaa111'), comments: 900 }]);
      // Room for about 330 records: 25 fit, the 901 of the stored count would not.
      await t.pool.query(
        `INSERT INTO ai_spend_daily (day, kind, credits) VALUES ($1, 'listen', 33000)
       ON CONFLICT (day, kind) DO UPDATE SET credits = EXCLUDED.credits`,
        [week],
      );
      const bd = new FakeBd();
      await finishCollectedJobs(bd, pick(thread('aaa111')), now);
      expect(bd.triggers).toHaveLength(1);
      expect((await jobOf(site.domainId)).counts.commentsCapped).toBeUndefined();
    });

    it('asks for a thread of more than 1000 comments: comment_limit holds it to 25', async () => {
      const { finishCollectedJobs } = await modules();
      const site = await t.site('ceiling', { profileStatus: 'active' });
      await collectingJob(
        site.domainId,
        [STORED_REF],
        [
          { url: thread('aaa111'), comments: 5000 },
          { url: thread('bbb222'), comments: 12 },
        ],
      );
      const bd = new FakeBd();
      await finishCollectedJobs(bd, pick(thread('aaa111'), thread('bbb222')), now);
      expect(bd.triggers).toHaveLength(1);
      expect(bd.triggers[0].inputs.map((i) => i.url)).toEqual([thread('aaa111'), thread('bbb222')]);
      expect((await jobOf(site.domainId)).counts.commentsTooLarge).toBeUndefined();
    });

    it('looks back from the date of each post, plus 2 days', async () => {
      const { finishCollectedJobs } = await modules();
      const site = await t.site('daysback', { profileStatus: 'active' });
      await collectingJob(
        site.domainId,
        [STORED_REF],
        [
          { url: thread('aaa111'), postedAt: new Date(now.getTime() - 30 * 86_400_000) },
          { url: thread('bbb222'), postedAt: new Date(now.getTime() - 86_400_000) },
          { url: thread('ccc333'), postedAt: null },
        ],
      );
      const bd = new FakeBd();
      await finishCollectedJobs(
        bd,
        pick(thread('aaa111'), thread('bbb222'), thread('ccc333')),
        now,
      );
      expect(bd.triggers[0].inputs).toEqual([
        { url: thread('aaa111'), days_back: 32, ...COMMENTS_INPUT_LIMITS },
        { url: thread('bbb222'), days_back: 7, ...COMMENTS_INPUT_LIMITS },
        { url: thread('ccc333'), days_back: 3650, ...COMMENTS_INPUT_LIMITS },
      ]);
    });

    it('counts every downloaded record in the ledger, and keeps the top 5', async () => {
      const { finishCollectedJobs } = await modules();
      const site = await t.site('bigthread', { profileStatus: 'active' });
      await collectingJob(site.domainId, [STORED_REF], [{ url: thread('aaa111') }]);
      const llm = stubLlm({
        threads: [{ url: thread('aaa111'), fit: 'Fit', promptIds: [] }],
        topics: [],
      });
      const bd = new FakeBd();
      await finishCollectedJobs(bd, llm, now);
      bd.comments = Array.from({ length: 40 }, (_, i) => comment(thread('aaa111'), `c${i}`, i));
      expect(await finishCollectedJobs(bd, llm, now)).toBe(1);
      expect(await commentsOf(site.domainId, thread('aaa111'))).toHaveLength(5);
      expect(await credits('listen')).toBe(40);
    });

    it('does not pick a thread that a card showed in an earlier week', async () => {
      const { finishCollectedJobs } = await modules();
      const site = await t.site('earlier', { profileStatus: 'active' });
      await t.gapWeek(site.domainId, earlierWeek, [
        { placeKey: thread('aaa111'), kind: 'listen_thread' },
        { placeKey: thread('bbb222'), kind: 'platform' },
      ]);
      await collectingJob(
        site.domainId,
        [STORED_REF],
        [{ url: thread('aaa111') }, { url: thread('bbb222') }],
      );
      const llm = stubLlm({
        threads: [
          { url: thread('aaa111'), fit: 'Seen', promptIds: [] },
          { url: thread('bbb222'), fit: 'New', promptIds: [] },
        ],
        topics: [],
      });
      await finishCollectedJobs(new FakeBd(), llm, now);
      const job = await jobOf(site.domainId);
      expect(job.selection.threads.map((x: { url: string }) => x.url)).toEqual([thread('bbb222')]);
      expect(llm.requests[0]).not.toContain(thread('aaa111'));
    });
  },
);
