import { randomBytes } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AiTrackingDb, DB_TESTS, OPEN_TIMEOUT_MS } from './helpers/aiTrackingDb';
import { VendorError } from '../services/aiTracking/vendors/types';
import type { BrightData, DatasetCall } from '../services/listen/brightdata';
import { sendOpsAlert } from '../services/opsAlert';

vi.mock('../services/opsAlert', () => ({ sendOpsAlert: vi.fn().mockResolvedValue(undefined) }));

const DAY = 86_400_000;

/** A Bright Data that lives in memory. It counts every call and never uses the network. */
class FakeBd implements BrightData {
  triggers: { dataset: DatasetCall; inputs: Record<string, unknown>[] }[] = [];
  progressCalls: string[] = [];
  downloadCalls: string[] = [];
  serpCalls: string[] = [];
  state: 'running' | 'ready' | 'failed' = 'ready';
  /** The state of one snapshot, before `state`. */
  stateOf = new Map<string, 'running' | 'ready' | 'failed'>();
  /** A keyword trigger with one of these keywords is down (unavailable). */
  downKeywords = new Set<string>();
  /** The records that a download returns, by dataset. */
  data: Partial<Record<DatasetCall, unknown>> = {};
  /** The SERP answer by query. A query that is not here gets an empty answer. */
  serpAnswers = new Map<string, unknown>();
  /** An error to throw, by operation (and, for a trigger, dataset or SERP query part). */
  failTrigger = new Map<DatasetCall, VendorError>();
  failDownload: VendorError | null = null;
  failSerp = new Map<string, VendorError>();
  private datasetOf = new Map<string, DatasetCall>();

  trigger(dataset: DatasetCall, inputs: Record<string, unknown>[]): Promise<string> {
    const error = this.failTrigger.get(dataset);
    if (error) return Promise.reject(error);
    if (inputs.some((i) => this.downKeywords.has(String(i.keyword)))) {
      return Promise.reject(new VendorError('unavailable', 'down'));
    }
    this.triggers.push({ dataset, inputs });
    const id = `snap-${this.triggers.length}`;
    this.datasetOf.set(id, dataset);
    return Promise.resolve(id);
  }
  progress(id: string): Promise<'running' | 'ready' | 'failed'> {
    this.progressCalls.push(id);
    return Promise.resolve(this.stateOf.get(id) ?? this.state);
  }
  download(id: string): Promise<unknown> {
    this.downloadCalls.push(id);
    if (this.failDownload) return Promise.reject(this.failDownload);
    return Promise.resolve(this.data[this.datasetOf.get(id) as DatasetCall] ?? []);
  }
  scrape(): Promise<unknown> {
    return Promise.reject(new Error('scrape is not used'));
  }
  serp(query: string): Promise<unknown> {
    this.serpCalls.push(query);
    for (const [part, error] of this.failSerp)
      if (query.includes(part)) return Promise.reject(error);
    return Promise.resolve(this.serpAnswers.get(query) ?? { organic: [] });
  }
  count(dataset: DatasetCall): number {
    return this.triggers.filter((t) => t.dataset === dataset).length;
  }
}

describe.skipIf(!DB_TESTS)('listen collect on a real database', { timeout: 120_000 }, () => {
  const t = new AiTrackingDb('ai-listen-collect');
  const week = '2031-03-10';
  const now = new Date(`${week}T10:00:00Z`);
  const fresh = new Date(now.getTime() - 2 * DAY).toISOString();
  const old = new Date(now.getTime() - 20 * DAY).toISOString();
  // A subreddit name that only this file uses, so the cleanup finds its URLs.
  const sub = `lc${randomBytes(3).toString('hex')}`;

  beforeAll(() => t.open(), OPEN_TIMEOUT_MS);
  afterEach(async () => {
    const { resetListenPause } = await import('../services/listen/pause');
    resetListenPause();
    vi.unstubAllEnvs();
    vi.mocked(sendOpsAlert).mockClear();
    await t.removeSites();
    await t.pool.query(`DELETE FROM ai_source_urls WHERE url LIKE $1`, [
      `https://www.reddit.com/r/${sub}/%`,
    ]);
    await t.pool.query(
      `DELETE FROM ai_spend_daily WHERE day >= '2031-01-01' AND day < '2032-01-01'`,
    );
  });
  afterAll(async () => {
    await t.close();
  }, 60_000);

  const thread = (id: string) => `https://www.reddit.com/r/${sub}/comments/${id}/`;

  async function activeSite(name: string, o: { plan?: string } = {}) {
    return t.site(name, { plan: o.plan, profileStatus: 'active' });
  }

  async function addJob(domainId: string, topics = ['crm tools', 'invoice software']) {
    await t.pool.query(
      `INSERT INTO ai_listen_jobs (domain_id, week_start, topics, status, created_at)
       VALUES ($1, $2, $3, 'waiting', $4)`,
      [domainId, week, topics, now],
    );
  }

  async function jobOf(domainId: string) {
    const { rows } = await t.pool.query(
      `SELECT status, error, snapshots, counts, lease_until FROM ai_listen_jobs WHERE domain_id = $1`,
      [domainId],
    );
    return rows[0];
  }

  async function postsOf(domainId: string) {
    const { rows } = await t.pool.query(
      `SELECT source, url, community, title, excerpt, score, comments, topic, cited_answers
         FROM ai_listen_posts WHERE domain_id = $1 ORDER BY url`,
      [domainId],
    );
    return rows;
  }

  async function credits(kind: string): Promise<number> {
    const { rows } = await t.pool.query(
      `SELECT COALESCE(SUM(credits), 0)::int AS n FROM ai_spend_daily WHERE kind = $1 AND day = $2`,
      [kind, week],
    );
    return rows[0].n;
  }

  /** A done track run whose answer cites a Reddit thread. */
  async function citedThread(
    domainId: string,
    id: string,
    o: { mentioned?: boolean; runDate?: string; branded?: boolean } = {},
  ): Promise<void> {
    const promptId = await t.prompt(domainId, 'track', false, { branded: o.branded ?? false });
    const runId = await t.run(domainId, {
      promptId,
      kind: 'track',
      runDate: o.runDate ?? '2031-03-05',
      status: 'done',
    });
    await t.pool.query('UPDATE ai_tracking_runs SET mentioned = $2 WHERE id = $1', [
      runId,
      o.mentioned ?? false,
    ]);
    const { rows } = await t.pool.query(
      `INSERT INTO ai_source_urls (url, host, first_label) VALUES ($1, 'www.reddit.com', 'reddit')
       ON CONFLICT (url) DO UPDATE SET host = EXCLUDED.host RETURNING id`,
      [`${thread(id)}some_slug/`],
    );
    await t.pool.query(
      'INSERT INTO ai_answer_sources (run_id, position, source_url_id) VALUES ($1, 1, $2)',
      [runId, rows[0].id],
    );
  }

  const redditRec = (id: string, over: Record<string, unknown> = {}) => ({
    url: `${thread(id)}a_post/`,
    title: `Post ${id}`,
    description: `Text of ${id}`,
    num_comments: 4,
    num_upvotes: 20,
    date_posted: fresh,
    community_name: sub,
    discovery_input: { keyword: 'crm tools' },
    ...over,
  });

  const xRec = (user: string, id: string, over: Record<string, unknown> = {}) => ({
    url: `https://x.com/${user}/status/${id}`,
    description: `Tweet ${id}`,
    likes: 7,
    replies: 1,
    date_posted: fresh,
    ...over,
  });

  async function modules() {
    const collect = await import('../services/listen/collect');
    const pause = await import('../services/listen/pause');
    const cited = await import('../services/listen/citedThreads');
    return { ...collect, ...pause, ...cited };
  }

  // --- citedRedditThreads ----------------------------------------------------

  it('lists the Reddit threads that AI cites without naming the brand, most answers first', async () => {
    const { citedRedditThreads } = await modules();
    const site = await activeSite('cited');
    await citedThread(site.domainId, 'aaa111');
    await citedThread(site.domainId, 'bbb222');
    await citedThread(site.domainId, 'bbb222');
    // Not counted: names the brand, branded prompt, outside the window.
    await citedThread(site.domainId, 'ccc333', { mentioned: true });
    await citedThread(site.domainId, 'ddd444', { branded: true });
    await citedThread(site.domainId, 'eee555', { runDate: '2031-02-01' });
    const rows = await citedRedditThreads(site.domainId, now, 5);
    expect(rows).toEqual([
      { url: thread('bbb222'), answers: 2 },
      { url: thread('aaa111'), answers: 1 },
    ]);
    expect(await citedRedditThreads(site.domainId, now, 1)).toHaveLength(1);
  });

  // --- trigger ---------------------------------------------------------------

  it('triggers once, stores 2 snapshot ids and sets collecting; a restart triggers nothing', async () => {
    const { triggerJobs, pollJobs } = await modules();
    const site = await activeSite('trigger');
    await citedThread(site.domainId, 'aaa111');
    await addJob(site.domainId);
    const bd = new FakeBd();
    expect(await triggerJobs(bd, now)).toBe(1);
    expect(bd.count('reddit_posts_keyword')).toBe(1);
    expect(bd.count('reddit_posts_url')).toBe(1);
    expect(bd.triggers[0].inputs).toEqual([
      { keyword: 'crm tools', date: 'Past week', num_of_posts: 9 },
      { keyword: 'invoice software', date: 'Past week', num_of_posts: 9 },
    ]);
    expect(bd.triggers[1].inputs).toEqual([{ url: thread('aaa111') }]);
    const job = await jobOf(site.domainId);
    expect(job.status).toBe('collecting');
    expect(job.lease_until).toBeNull();
    expect(job.snapshots).toEqual([
      { call: 'reddit_posts_keyword', snapshotId: 'snap-1', state: 'running' },
      { call: 'reddit_posts_url', snapshotId: 'snap-2', state: 'running' },
    ]);

    // The restart case: the job went back to waiting after the 2 triggers. Nothing is sent again.
    await t.pool.query(`UPDATE ai_listen_jobs SET status = 'waiting' WHERE domain_id = $1`, [
      site.domainId,
    ]);
    expect(await triggerJobs(bd, now)).toBe(1);
    expect(bd.triggers).toHaveLength(2);
    expect((await jobOf(site.domainId)).status).toBe('collecting');

    // The poll uses the stored ids.
    bd.state = 'running';
    await pollJobs(bd, now);
    expect(bd.progressCalls.sort()).toEqual(['snap-1', 'snap-2']);
    expect(bd.downloadCalls).toEqual([]);
  });

  it('sends no cited-thread request when AI cites no Reddit thread', async () => {
    const { triggerJobs } = await modules();
    const site = await activeSite('nocited');
    await addJob(site.domainId);
    const bd = new FakeBd();
    await triggerJobs(bd, now);
    expect(bd.count('reddit_posts_url')).toBe(0);
    expect((await jobOf(site.domainId)).snapshots).toHaveLength(1);
  });

  it('keeps the first snapshot id when the second trigger fails, and triggers only the missing one', async () => {
    const { triggerJobs } = await modules();
    const site = await activeSite('partial');
    await citedThread(site.domainId, 'aaa111');
    await addJob(site.domainId);
    const bd = new FakeBd();
    bd.failTrigger.set('reddit_posts_url', new VendorError('unavailable', 'down'));
    expect(await triggerJobs(bd, now)).toBe(0);
    let job = await jobOf(site.domainId);
    expect(job.status).toBe('waiting');
    expect(job.lease_until).toBeNull();
    expect(job.snapshots).toEqual([
      { call: 'reddit_posts_keyword', snapshotId: 'snap-1', state: 'running' },
    ]);
    bd.failTrigger.clear();
    expect(await triggerJobs(bd, now)).toBe(1);
    expect(bd.count('reddit_posts_keyword')).toBe(1);
    expect(bd.count('reddit_posts_url')).toBe(1);
    job = await jobOf(site.domainId);
    expect(job.status).toBe('collecting');
    expect(job.snapshots).toHaveLength(2);
  });

  it('ends the job of an inactive site with site_inactive and calls Bright Data never', async () => {
    const { triggerJobs } = await modules();
    const paused = await activeSite('paused');
    await t.pool.query('UPDATE domains SET paused_at = NOW() WHERE id = $1', [paused.domainId]);
    const free = await activeSite('freeplan', { plan: 'free' });
    const live = await activeSite('live');
    for (const s of [paused, free, live]) await addJob(s.domainId);
    const bd = new FakeBd();
    await triggerJobs(bd, now);
    for (const s of [paused, free]) {
      expect(await jobOf(s.domainId)).toMatchObject({ status: 'failed', error: 'site_inactive' });
    }
    expect((await jobOf(live.domainId)).status).toBe('collecting');
    expect(bd.triggers).toHaveLength(1);
  });

  it('ends a job skipped with error capped before its first trigger when the month is at the cap', async () => {
    const { triggerJobs } = await modules();
    const site = await activeSite('capfirst');
    await addJob(site.domainId);
    await t.pool.query(
      `INSERT INTO ai_spend_daily (day, kind, credits) VALUES ($1, 'listen', $2)`,
      [week, 100_000_000],
    );
    const bd = new FakeBd();
    expect(await triggerJobs(bd, now)).toBe(0);
    expect(bd.triggers).toEqual([]);
    expect(await jobOf(site.domainId)).toMatchObject({
      status: 'skipped',
      error: 'capped',
      lease_until: null,
    });
  });

  it('a job that has started is not stopped by the cap: its spend was counted when it was made', async () => {
    const { triggerJobs } = await modules();
    const site = await activeSite('capstarted');
    await citedThread(site.domainId, 'aaa111');
    await t.pool.query(
      `INSERT INTO ai_listen_jobs (domain_id, week_start, topics, status, snapshots, created_at)
       VALUES ($1, $2, '{crm tools}', 'waiting', $3::jsonb, $4)`,
      [
        site.domainId,
        week,
        JSON.stringify([{ call: 'reddit_posts_keyword', snapshotId: 'k-1', state: 'running' }]),
        now,
      ],
    );
    await t.pool.query(
      `INSERT INTO ai_spend_daily (day, kind, credits) VALUES ($1, 'listen', $2)`,
      [week, 100_000_000],
    );
    const bd = new FakeBd();
    await triggerJobs(bd, now);
    expect(bd.count('reddit_posts_url')).toBe(1);
    expect((await jobOf(site.domainId)).status).toBe('collecting');
  });

  // --- poll ------------------------------------------------------------------

  it('polls a newer job with a running snapshot when older collecting jobs have none', async () => {
    const { pollJobs } = await modules();
    const stored = { call: 'reddit_posts_keyword', snapshotId: 'old-snap', state: 'stored' };
    for (let i = 0; i < 3; i++) {
      const site = await activeSite(`oldjob${i}`);
      await t.pool.query(
        `INSERT INTO ai_listen_jobs (domain_id, week_start, topics, status, snapshots, created_at)
         VALUES ($1, $2, '{crm tools}', 'collecting', $3::jsonb, $4)`,
        [site.domainId, week, JSON.stringify([stored]), new Date(now.getTime() - 3_600_000)],
      );
    }
    const newer = await activeSite('newjob');
    await t.pool.query(
      `INSERT INTO ai_listen_jobs (domain_id, week_start, topics, status, snapshots, created_at)
       VALUES ($1, $2, '{crm tools}', 'collecting', $3::jsonb, $4)`,
      [
        newer.domainId,
        week,
        JSON.stringify([
          { call: 'reddit_posts_keyword', snapshotId: 'new-snap', state: 'running' },
          { call: 'reddit_comments_url', snapshotId: 'cm-snap', state: 'running' },
        ]),
        now,
      ],
    );
    const bd = new FakeBd();
    bd.data.reddit_posts_keyword = [redditRec('new001')];
    // The fake maps a snapshot id to its dataset by its own triggers.
    (bd as unknown as { datasetOf: Map<string, DatasetCall> }).datasetOf.set(
      'new-snap',
      'reddit_posts_keyword',
    );
    expect(await pollJobs(bd, now)).toBe(1);
    expect(bd.downloadCalls).toEqual(['new-snap']);
    expect((await postsOf(newer.domainId)).map((r) => r.url)).toEqual([thread('new001')]);
  });

  it('3 older jobs whose snapshots stay running do not stall a newer ready job', async () => {
    const { pollJobs } = await modules();
    const bd = new FakeBd();
    for (let i = 0; i < 3; i++) {
      const site = await activeSite(`stuck${i}`);
      await t.pool.query(
        `INSERT INTO ai_listen_jobs (domain_id, week_start, topics, status, snapshots, created_at)
         VALUES ($1, $2, '{crm tools}', 'collecting', $3::jsonb, $4)`,
        [
          site.domainId,
          week,
          JSON.stringify([
            { call: 'reddit_posts_keyword', snapshotId: `stuck-${i}`, state: 'running' },
          ]),
          new Date(now.getTime() - 3_600_000),
        ],
      );
      bd.stateOf.set(`stuck-${i}`, 'running');
    }
    const newer = await activeSite('ready');
    await t.pool.query(
      `INSERT INTO ai_listen_jobs (domain_id, week_start, topics, status, snapshots, created_at)
       VALUES ($1, $2, '{crm tools}', 'collecting', $3::jsonb, $4)`,
      [
        newer.domainId,
        week,
        JSON.stringify([{ call: 'reddit_posts_keyword', snapshotId: 'ready-1', state: 'running' }]),
        now,
      ],
    );
    (bd as unknown as { datasetOf: Map<string, DatasetCall> }).datasetOf.set(
      'ready-1',
      'reddit_posts_keyword',
    );
    bd.data.reddit_posts_keyword = [redditRec('new001')];
    await pollJobs(bd, now);
    await pollJobs(bd, new Date(now.getTime() + 2 * 60_000));
    expect((await jobOf(newer.domainId)).snapshots[0].state).toBe('stored');
    expect(await postsOf(newer.domainId)).toHaveLength(1);
  });

  it('3 older jobs that Bright Data cannot start do not stall a newer job', async () => {
    const { triggerJobs } = await modules();
    const bd = new FakeBd();
    const older: string[] = [];
    for (let i = 0; i < 3; i++) {
      const site = await activeSite(`down${i}`);
      await t.pool.query(
        `INSERT INTO ai_listen_jobs (domain_id, week_start, topics, status, created_at)
         VALUES ($1, $2, $3, 'waiting', $4)`,
        [site.domainId, week, [`down topic ${i}`], new Date(now.getTime() - 3_600_000)],
      );
      bd.downKeywords.add(`down topic ${i}`);
      older.push(site.domainId);
    }
    const newer = await activeSite('upnow');
    await addJob(newer.domainId);
    await triggerJobs(bd, now);
    await triggerJobs(bd, new Date(now.getTime() + 2 * 60_000));
    expect((await jobOf(newer.domainId)).status).toBe('collecting');
    // A job that made no progress steps aside for 5 minutes.
    for (const id of older) {
      const job = await jobOf(id);
      expect(job.status).toBe('waiting');
      expect(new Date(job.lease_until).getTime()).toBe(now.getTime() + 5 * 60_000);
    }
  });

  it('stores the kept posts once and counts the downloaded records in the ledger', async () => {
    const { triggerJobs, pollJobs } = await modules();
    const site = await activeSite('poll');
    await citedThread(site.domainId, 'aaa111');
    await citedThread(site.domainId, 'aaa111');
    await addJob(site.domainId);
    const bd = new FakeBd();
    bd.data.reddit_posts_keyword = [
      redditRec('new001', { description: 'x'.repeat(1500) }),
      redditRec('old002', { date_posted: old }),
      redditRec('rem003', { description: '[removed]' }),
      redditRec('own004', { external_url: `https://blog.${site.hostname}/post` }),
      redditRec('lck005', { is_locked: true }),
      { ...redditRec('shr006'), url: `https://www.reddit.com/r/${sub}/s/abcdef` },
      { ...redditRec('ftp007'), url: 'ftp://example.com/x' },
      // The cited thread is also found by keyword: one row.
      redditRec('aaa111', { num_upvotes: 99 }),
    ];
    bd.data.reddit_posts_url = [
      redditRec('aaa111', { date_posted: old, num_upvotes: 55, discovery_input: null }),
      redditRec('arc008', { is_archived: true }),
    ];
    await triggerJobs(bd, now);
    expect(await pollJobs(bd, now)).toBe(2);
    const rows = await postsOf(site.domainId);
    expect(rows.map((r) => r.url)).toEqual([thread('aaa111'), thread('new001')]);
    const cited = rows[0];
    expect(cited).toMatchObject({ source: 'reddit', cited_answers: 2, community: sub });
    const fresh1 = rows[1];
    expect(fresh1).toMatchObject({
      source: 'reddit',
      title: 'Post new001',
      score: 20,
      comments: 4,
      topic: 'crm tools',
      cited_answers: 0,
    });
    expect(fresh1.excerpt).toHaveLength(1000);
    const job = await jobOf(site.domainId);
    expect(job.status).toBe('collecting');
    expect(job.lease_until).toBeNull();
    expect(job.snapshots.map((s: { state: string }) => s.state)).toEqual(['stored', 'stored']);
    expect(job.counts).toMatchObject({
      redditFound: 8,
      citedFound: 2,
      redditKept: 3,
      failedSnapshots: 0,
    });
    expect(await credits('listen')).toBe(10);

    // A second poll downloads nothing, adds no row and no spend.
    const downloads = bd.downloadCalls.length;
    expect(await pollJobs(bd, now)).toBe(0);
    expect(bd.downloadCalls).toHaveLength(downloads);
    expect(await postsOf(site.domainId)).toHaveLength(2);
    expect(await credits('listen')).toBe(10);
  });

  it('stores a job with 10 keywords that return no record: 0 posts, refs stored', async () => {
    const { triggerJobs, pollJobs } = await modules();
    const site = await activeSite('empty');
    const topics = Array.from({ length: 10 }, (_, i) => `topic number ${i}`);
    await addJob(site.domainId, topics);
    const bd = new FakeBd();
    bd.data.reddit_posts_keyword = [];
    await triggerJobs(bd, now);
    expect(bd.triggers[0].inputs).toHaveLength(10);
    expect(await pollJobs(bd, now)).toBe(1);
    const job = await jobOf(site.domainId);
    expect(job.snapshots).toEqual([
      { call: 'reddit_posts_keyword', snapshotId: 'snap-1', state: 'stored' },
    ]);
    expect(job.counts.redditFound).toBe(0);
    expect(await postsOf(site.domainId)).toEqual([]);
    expect(await credits('listen')).toBe(0);
  });

  it('marks a failed snapshot and counts it', async () => {
    const { triggerJobs, pollJobs } = await modules();
    const site = await activeSite('failedsnap');
    await addJob(site.domainId);
    const bd = new FakeBd();
    await triggerJobs(bd, now);
    bd.state = 'failed';
    await pollJobs(bd, now);
    const job = await jobOf(site.domainId);
    expect(job.snapshots[0].state).toBe('failed');
    expect(job.counts.failedSnapshots).toBe(1);
    expect(bd.downloadCalls).toEqual([]);
  });

  it('leaves the ref running when the download is not ready (202)', async () => {
    const { triggerJobs, pollJobs } = await modules();
    const site = await activeSite('notready');
    await addJob(site.domainId);
    const bd = new FakeBd();
    await triggerJobs(bd, now);
    bd.failDownload = new VendorError('unavailable', 'not ready');
    expect(await pollJobs(bd, now)).toBe(0);
    const job = await jobOf(site.domainId);
    expect(job.snapshots[0].state).toBe('running');
    // No progress: the job steps aside for 5 minutes.
    expect(new Date(job.lease_until).getTime()).toBe(now.getTime() + 5 * 60_000);
    expect(await pollJobs(bd, new Date(now.getTime() + 2 * 60_000))).toBe(0);
    // A tick after the 5 minutes finds the data.
    bd.failDownload = null;
    bd.data.reddit_posts_keyword = [redditRec('new001')];
    expect(await pollJobs(bd, new Date(now.getTime() + 6 * 60_000))).toBe(1);
    expect(await postsOf(site.domainId)).toHaveLength(1);
  });

  it('counts the estimate of a download whose 2xx answer cannot be read, once', async () => {
    const { triggerJobs, pollJobs } = await modules();
    const site = await activeSite('unparse');
    await addJob(site.domainId);
    const bd = new FakeBd();
    await triggerJobs(bd, now);
    bd.failDownload = new VendorError('other', 'brightdata download unparseable_response');
    await pollJobs(bd, now);
    const job = await jobOf(site.domainId);
    expect(job.snapshots[0].state).toBe('failed');
    // 10 topics x 9 posts: the estimate of the keyword request.
    expect(await credits('listen')).toBe(90);
    await pollJobs(bd, new Date(now.getTime() + 10 * 60_000));
    expect(await credits('listen')).toBe(90);
  });

  it('counts nothing for a download that fails with another error', async () => {
    const { triggerJobs, pollJobs } = await modules();
    const site = await activeSite('badreq');
    await addJob(site.domainId);
    const bd = new FakeBd();
    await triggerJobs(bd, now);
    bd.failDownload = new VendorError('other', 'brightdata download returned HTTP 400');
    await pollJobs(bd, now);
    expect((await jobOf(site.domainId)).snapshots[0].state).toBe('failed');
    expect(await credits('listen')).toBe(0);
  });

  it('does not touch the comments ref', async () => {
    const { pollJobs } = await modules();
    const site = await activeSite('comments');
    await t.pool.query(
      `INSERT INTO ai_listen_jobs (domain_id, week_start, topics, status, snapshots)
       VALUES ($1, $2, ARRAY['a b'], 'collecting', $3::jsonb)`,
      [
        site.domainId,
        week,
        JSON.stringify([{ call: 'reddit_comments_url', snapshotId: 'c-1', state: 'running' }]),
      ],
    );
    const bd = new FakeBd();
    await pollJobs(bd, now);
    expect(bd.progressCalls).toEqual([]);
    expect((await jobOf(site.domainId)).snapshots[0].state).toBe('running');
  });

  // --- X ---------------------------------------------------------------------

  it('with X on, sends at most 6 status links of a keyword to the X trigger and stores the X posts', async () => {
    vi.stubEnv('LISTEN_X_ENABLED', '1');
    vi.stubEnv('BRIGHTDATA_SERP_ZONE', 'zone1');
    const { triggerJobs, pollJobs } = await modules();
    const site = await activeSite('xon');
    await addJob(site.domainId, ['crm tools', 'invoice software', 'billing app']);
    const bd = new FakeBd();
    const links = Array.from({ length: 8 }, (_, i) => `https://x.com/user${i}/status/10${i}`);
    bd.serpAnswers.set('site:x.com "crm tools"', {
      organic: [
        { link: 'https://x.com/someone' },
        ...links.map((link) => ({ link })),
        { link: 'https://example.com/page' },
      ],
    });
    bd.serpAnswers.set('site:x.com "invoice software"', {
      organic: [{ link: 'https://twitter.com/zed/status/555' }],
    });
    await triggerJobs(bd, now);
    expect(bd.serpCalls).toEqual([
      'site:x.com "crm tools"',
      'site:x.com "invoice software"',
      'site:x.com "billing app"',
    ]);
    expect(await credits('listen_serp')).toBe(3);
    expect(bd.count('x_posts_url')).toBe(1);
    const sent = bd.triggers.find((tr) => tr.dataset === 'x_posts_url')!.inputs.map((i) => i.url);
    expect(sent).toEqual([...links.slice(0, 6), 'https://x.com/zed/status/555']);
    const job = await jobOf(site.domainId);
    expect(job.counts.serpLinks).toBe(7);

    bd.data.x_posts_url = [
      xRec('user0', '100'),
      xRec('user1', '101', { date_posted: old }),
      { ...xRec('zed', '555'), url: 'https://twitter.com/zed/status/555' },
    ];
    await pollJobs(bd, now);
    const rows = (await postsOf(site.domainId)).filter((r) => r.source === 'x');
    expect(rows.map((r) => r.url)).toEqual([
      'https://x.com/user0/status/100',
      'https://x.com/zed/status/555',
    ]);
    expect(rows[0]).toMatchObject({ community: null, title: null, score: 7, comments: 1 });
    expect(rows.map((r) => r.topic)).toEqual(['crm tools', 'invoice software']);
    expect((await jobOf(site.domainId)).counts).toMatchObject({ xFound: 3, xKept: 2 });
  });

  it('with X off, makes no SERP call', async () => {
    const { triggerJobs } = await modules();
    const site = await activeSite('xoff');
    await addJob(site.domainId);
    const bd = new FakeBd();
    await triggerJobs(bd, now);
    expect(bd.serpCalls).toEqual([]);
    expect(bd.count('x_posts_url')).toBe(0);
  });

  it('keeps the links of the other keywords when one SERP call fails, and never repeats a stored SERP call', async () => {
    vi.stubEnv('LISTEN_X_ENABLED', '1');
    vi.stubEnv('BRIGHTDATA_SERP_ZONE', 'zone1');
    const { triggerJobs } = await modules();
    const site = await activeSite('serperr');
    await addJob(site.domainId, ['crm tools', 'invoice software', 'billing app']);
    const bd = new FakeBd();
    bd.serpAnswers.set('site:x.com "crm tools"', {
      organic: [{ link: 'https://x.com/a/status/1' }],
    });
    bd.serpAnswers.set('site:x.com "billing app"', {
      organic: [{ link: 'https://x.com/b/status/2' }],
    });
    bd.failSerp.set('invoice software', new VendorError('unavailable', 'down'));
    await triggerJobs(bd, now);
    // The job waits for the failed keyword. The 2 good ones are stored and counted.
    let job = await jobOf(site.domainId);
    expect(job.status).toBe('waiting');
    expect(await credits('listen_serp')).toBe(2);
    bd.failSerp.clear();
    bd.serpAnswers.set('site:x.com "invoice software"', {
      organic: [{ link: 'https://x.com/c/status/3' }],
    });
    await triggerJobs(bd, now);
    expect(bd.serpCalls.filter((q) => q.includes('crm tools'))).toHaveLength(1);
    expect(bd.serpCalls.filter((q) => q.includes('invoice software'))).toHaveLength(2);
    job = await jobOf(site.domainId);
    expect(job.status).toBe('collecting');
    const sent = bd.triggers.find((tr) => tr.dataset === 'x_posts_url')!.inputs.map((i) => i.url);
    expect([...sent].sort()).toEqual([
      'https://x.com/a/status/1',
      'https://x.com/b/status/2',
      'https://x.com/c/status/3',
    ]);
  });

  it('gives up a keyword whose SERP call is down for an hour, so Reddit is not held back', async () => {
    vi.stubEnv('LISTEN_X_ENABLED', '1');
    vi.stubEnv('BRIGHTDATA_SERP_ZONE', 'zone1');
    const { triggerJobs } = await modules();
    const site = await activeSite('serpdown');
    await addJob(site.domainId, ['crm tools']);
    const bd = new FakeBd();
    bd.failSerp.set('crm tools', new VendorError('rate_limited', 'slow down'));
    await triggerJobs(bd, now);
    expect((await jobOf(site.domainId)).status).toBe('waiting');
    await triggerJobs(bd, new Date(now.getTime() + 2 * 3_600_000));
    expect((await jobOf(site.domainId)).status).toBe('collecting');
    expect(bd.count('x_posts_url')).toBe(0);
  });

  it('drops a keyword whose SERP call fails with a permanent error and goes on', async () => {
    vi.stubEnv('LISTEN_X_ENABLED', '1');
    vi.stubEnv('BRIGHTDATA_SERP_ZONE', 'zone1');
    const { triggerJobs } = await modules();
    const site = await activeSite('serpother');
    await addJob(site.domainId, ['crm tools', 'invoice software']);
    const bd = new FakeBd();
    bd.serpAnswers.set('site:x.com "invoice software"', {
      organic: [{ link: 'https://x.com/c/status/3' }],
    });
    bd.failSerp.set('crm tools', new VendorError('other', 'bad'));
    await triggerJobs(bd, now);
    const job = await jobOf(site.domainId);
    expect(job.status).toBe('collecting');
    expect(job.counts.serpLinks).toBe(1);
    expect(await credits('listen_serp')).toBe(1);
  });

  it('counts 1 SERP call for a SERP answer that cannot be read', async () => {
    vi.stubEnv('LISTEN_X_ENABLED', '1');
    vi.stubEnv('BRIGHTDATA_SERP_ZONE', 'zone1');
    const { triggerJobs } = await modules();
    const site = await activeSite('serpparse');
    await addJob(site.domainId, ['crm tools', 'invoice software']);
    const bd = new FakeBd();
    bd.failSerp.set('crm tools', new VendorError('other', 'brightdata serp unparseable_response'));
    await triggerJobs(bd, now);
    const job = await jobOf(site.domainId);
    expect(job.snapshots).toContainEqual({
      call: 'serp',
      snapshotId: null,
      state: 'failed',
      keyword: 'crm tools',
    });
    // The failed keyword and the good one, which found nothing.
    expect(await credits('listen_serp')).toBe(2);
  });

  // --- pause -----------------------------------------------------------------

  it('pauses Listen and sends one alert when the key is rejected', async () => {
    const { triggerJobs, listenPaused } = await modules();
    const a = await activeSite('auth-a');
    const b = await activeSite('auth-b');
    await addJob(a.domainId);
    await addJob(b.domainId);
    const bd = new FakeBd();
    bd.failTrigger.set('reddit_posts_keyword', new VendorError('auth', 'rejected'));
    expect(await triggerJobs(bd, now)).toBe(0);
    expect(listenPaused(now)).toBe(true);
    expect(sendOpsAlert).toHaveBeenCalledTimes(1);
    for (const s of [a, b]) {
      const job = await jobOf(s.domainId);
      expect(job.status).toBe('waiting');
      expect(job.lease_until).toBeNull();
    }
    // While paused, the step does nothing.
    bd.failTrigger.clear();
    expect(await triggerJobs(bd, now)).toBe(0);
    expect(bd.triggers).toEqual([]);
    expect(sendOpsAlert).toHaveBeenCalledTimes(1);
  });

  it('pauses on out_of_credits during a poll, once', async () => {
    const { triggerJobs, pollJobs, listenPaused } = await modules();
    const site = await activeSite('credits');
    await addJob(site.domainId);
    const bd = new FakeBd();
    await triggerJobs(bd, now);
    bd.failDownload = new VendorError('out_of_credits', 'no credits');
    await pollJobs(bd, now);
    expect(listenPaused(now)).toBe(true);
    expect(sendOpsAlert).toHaveBeenCalledTimes(1);
    const job = await jobOf(site.domainId);
    expect(job.snapshots[0].state).toBe('running');
    expect(job.lease_until).toBeNull();
  });
});
