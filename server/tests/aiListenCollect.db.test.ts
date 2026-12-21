import { randomBytes } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AiTrackingDb, DB_TESTS, OPEN_TIMEOUT_MS } from './helpers/aiTrackingDb';
import { FakeBd, VendorError, listenCollectKit } from './helpers/listenCollect';
import { sendOpsAlert } from '../services/opsAlert';

vi.mock('../services/opsAlert', () => ({ sendOpsAlert: vi.fn().mockResolvedValue(undefined) }));

/**
 * The trigger and the poll of Listen. The keyword path and the Reddit SERP fallback are in
 * aiListenFallback.db.test.ts, the SERP paths in aiListenSerp.db.test.ts.
 */
describe.skipIf(!DB_TESTS)('listen collect on a real database', { timeout: 120_000 }, () => {
  const t = new AiTrackingDb('ai-listen-collect');
  const week = '2031-03-10';
  const now = new Date(`${week}T10:00:00Z`);
  // A subreddit name that only this file uses, so the cleanup finds its URLs.
  const k = listenCollectKit(t, week, now, `lc${randomBytes(3).toString('hex')}`);
  const { thread, activeSite, addJob, jobWithRefs, jobOf, postsOf, credits, citedThread } = k;
  const { redditRec, kwRec } = k;

  beforeAll(() => t.open(), OPEN_TIMEOUT_MS);
  afterEach(async () => {
    const { resetListenPause } = await import('../services/listen/pause');
    resetListenPause();
    vi.unstubAllEnvs();
    vi.mocked(sendOpsAlert).mockClear();
    await k.cleanup();
  });
  afterAll(async () => {
    await t.close();
  }, 60_000);

  async function modules() {
    const collect = await import('../services/listen/collect');
    const pause = await import('../services/listen/pause');
    const cited = await import('../services/listen/citedThreads');
    return { ...collect, ...pause, ...cited };
  }

  const urlRef = (snapshotId: string, state = 'running') => ({
    call: 'reddit_posts_url',
    snapshotId,
    state,
  });
  /** The cited collect of a job: the fallback can add SERP refs after it. */
  const citedOf = (job: { snapshots: { call: string; state: string }[] }) =>
    job.snapshots.find((r) => r.call === 'reddit_posts_url');
  const kwInput = (keyword: string) => ({ keyword, date: 'Past week', num_of_posts: 9 });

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

  it('triggers 1 discover by keyword and 1 collect of the cited threads, and a restart repeats nothing', async () => {
    const { triggerJobs, pollJobs } = await modules();
    const site = await activeSite('trigger');
    await citedThread(site.domainId, 'aaa111');
    await addJob(site.domainId);
    const bd = new FakeBd();
    expect(await triggerJobs(bd, now)).toBe(1);
    expect(bd.serpCalls).toEqual([]);
    expect(bd.triggers).toEqual([
      {
        dataset: 'reddit_posts_keyword',
        inputs: [kwInput('crm tools'), kwInput('invoice software')],
      },
      { dataset: 'reddit_posts_url', inputs: [{ url: thread('aaa111') }] },
    ]);
    const job = await jobOf(site.domainId);
    expect(job.status).toBe('collecting');
    expect(job.lease_until).toBeNull();
    expect(job.snapshots).toEqual([
      { call: 'reddit_posts_keyword', snapshotId: 'snap-1', state: 'running' },
      {
        call: 'reddit_posts_url',
        purpose: 'cited',
        urls: [thread('aaa111')],
        snapshotId: 'snap-2',
        state: 'running',
      },
    ]);

    // The restart case: the job went back to waiting after the trigger. Nothing is sent again.
    await t.pool.query(`UPDATE ai_listen_jobs SET status = 'waiting' WHERE domain_id = $1`, [
      site.domainId,
    ]);
    expect(await triggerJobs(bd, now)).toBe(1);
    expect(bd.triggers).toHaveLength(2);
    expect(bd.serpCalls).toEqual([]);
    expect((await jobOf(site.domainId)).status).toBe('collecting');

    // The poll uses the stored ids.
    bd.state = 'running';
    await pollJobs(bd, now);
    expect(bd.progressCalls).toEqual(['snap-1', 'snap-2']);
    expect(bd.downloadCalls).toEqual([]);
  });

  it('triggers no cited collect when AI cites no thread, and still moves on', async () => {
    const { triggerJobs } = await modules();
    const site = await activeSite('nothing');
    await addJob(site.domainId);
    const bd = new FakeBd();
    expect(await triggerJobs(bd, now)).toBe(1);
    expect(bd.triggers.map((x) => x.dataset)).toEqual(['reddit_posts_keyword']);
    const job = await jobOf(site.domainId);
    expect(job.status).toBe('collecting');
    expect(job.snapshots.map((r: { call: string }) => r.call)).toEqual(['reddit_posts_keyword']);
  });

  it('keeps the keyword ref when the cited trigger fails, and later triggers only the cited collect', async () => {
    const { triggerJobs } = await modules();
    const site = await activeSite('partial');
    await citedThread(site.domainId, 'aaa111');
    await addJob(site.domainId);
    const bd = new FakeBd();
    bd.failTrigger.set('reddit_posts_url', new VendorError('unavailable', 'down'));
    expect(await triggerJobs(bd, now)).toBe(0);
    let job = await jobOf(site.domainId);
    expect(job.status).toBe('waiting');
    // The keyword ref was stored: the tick moved the job on, so it is released.
    expect(job.lease_until).toBeNull();
    expect(job.snapshots).toHaveLength(1);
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
    for (const s of [paused, free]) await addJob(s.domainId, ['inactive topic']);
    await addJob(live.domainId, ['live topic']);
    const bd = new FakeBd();
    await triggerJobs(bd, now);
    for (const s of [paused, free]) {
      expect(await jobOf(s.domainId)).toMatchObject({ status: 'failed', error: 'site_inactive' });
    }
    expect((await jobOf(live.domainId)).status).toBe('collecting');
    expect(bd.triggers).toEqual([
      { dataset: 'reddit_posts_keyword', inputs: [kwInput('live topic')] },
    ]);
  });

  it('ends a job skipped with error capped before its first call when the month is at the cap', async () => {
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
    expect(bd.serpCalls).toEqual([]);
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
    const keywordRef = { call: 'reddit_posts_keyword', snapshotId: 'k-1', state: 'running' };
    await jobWithRefs(site.domainId, 'waiting', [keywordRef]);
    await t.pool.query(
      `INSERT INTO ai_spend_daily (day, kind, credits) VALUES ($1, 'listen', $2)`,
      [week, 100_000_000],
    );
    const bd = new FakeBd();
    await triggerJobs(bd, now);
    expect(bd.count('reddit_posts_keyword')).toBe(0);
    expect(bd.count('reddit_posts_url')).toBe(1);
    expect((await jobOf(site.domainId)).status).toBe('collecting');
  });

  it('3 older jobs whose keyword triggers are down do not stall a newer job', async () => {
    const { triggerJobs } = await modules();
    const bd = new FakeBd();
    const older: string[] = [];
    for (let i = 0; i < 3; i++) {
      const site = await activeSite(`down${i}`);
      await t.pool.query(
        `INSERT INTO ai_listen_jobs (domain_id, week_start, topics, status, created_at)
         VALUES ($1, $2, $3, 'waiting', $4)`,
        [site.domainId, week, [`down topic ${i}`], new Date(now.getTime() - 30 * 60_000)],
      );
      bd.failKeyword.set(`down topic ${i}`, new VendorError('unavailable', 'down'));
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

  // --- poll ------------------------------------------------------------------

  it('polls a newer job with a running snapshot when older collecting jobs have none', async () => {
    const { pollJobs } = await modules();
    for (let i = 0; i < 3; i++) {
      const site = await activeSite(`oldjob${i}`);
      await jobWithRefs(
        site.domainId,
        'collecting',
        [urlRef('old-snap', 'stored')],
        new Date(now.getTime() - 3_600_000),
      );
    }
    const newer = await activeSite('newjob');
    await jobWithRefs(newer.domainId, 'collecting', [
      urlRef('new-snap'),
      { call: 'reddit_comments_url', snapshotId: 'cm-snap', state: 'running' },
    ]);
    const bd = new FakeBd();
    bd.data.reddit_posts_url = [redditRec('new001')];
    bd.datasetOf.set('new-snap', 'reddit_posts_url');
    expect(await pollJobs(bd, now)).toBe(1);
    expect(bd.downloadCalls).toEqual(['new-snap']);
    expect((await postsOf(newer.domainId)).map((r) => r.url)).toEqual([thread('new001')]);
  });

  it('3 older jobs whose snapshots stay running do not stall a newer ready job', async () => {
    const { pollJobs } = await modules();
    const bd = new FakeBd();
    for (let i = 0; i < 3; i++) {
      const site = await activeSite(`stuck${i}`);
      await jobWithRefs(
        site.domainId,
        'collecting',
        [urlRef(`stuck-${i}`)],
        new Date(now.getTime() - 3_600_000),
      );
      bd.stateOf.set(`stuck-${i}`, 'running');
    }
    const newer = await activeSite('ready');
    await jobWithRefs(newer.domainId, 'collecting', [urlRef('ready-1')]);
    bd.datasetOf.set('ready-1', 'reddit_posts_url');
    bd.data.reddit_posts_url = [redditRec('new001')];
    await pollJobs(bd, now);
    await pollJobs(bd, new Date(now.getTime() + 2 * 60_000));
    expect((await jobOf(newer.domainId)).snapshots[0].state).toBe('stored');
    expect(await postsOf(newer.domainId)).toHaveLength(1);
  });

  it('stores the kept posts once and counts the downloaded records in the ledger', async () => {
    const { triggerJobs, pollJobs } = await modules();
    const site = await activeSite('poll');
    await citedThread(site.domainId, 'aaa111');
    await citedThread(site.domainId, 'aaa111');
    await addJob(site.domainId);
    const bd = new FakeBd();
    const kw = (id: string, over: Record<string, unknown> = {}) => kwRec(id, 'crm tools', over);
    bd.data.reddit_posts_keyword = [
      kw('new001', { description: 'x'.repeat(1500) }),
      kw('old002', { date_posted: k.old }),
      kw('rem003', { description: '[removed]' }),
      kw('own004', { description: `See https://blog.${site.hostname}/post` }),
      kw('lck005', { locked_post: true }),
      { ...kw('shr006'), url: `https://www.reddit.com/r/x/s/abcdef` },
      { ...kw('ftp007'), url: 'ftp://example.com/x' },
      // Found by keyword and cited by AI: one row, with the keyword and the answers.
      kw('aaa111', { date_posted: k.old, num_upvotes: 55 }),
      kw('arc008', { archived: 'true' }),
    ];
    bd.data.reddit_posts_url = [redditRec('aaa111', { date_posted: k.old })];
    await triggerJobs(bd, now);
    expect(await pollJobs(bd, now)).toBe(2);
    const rows = await postsOf(site.domainId);
    expect(rows.map((r) => r.url)).toEqual([thread('aaa111'), thread('new001')]);
    expect(rows[0]).toMatchObject({ source: 'reddit', cited_answers: 2, topic: 'crm tools' });
    expect(rows[1]).toMatchObject({
      source: 'reddit',
      title: 'Post new001',
      score: 20,
      comments: 4,
      topic: 'crm tools',
      cited_answers: 0,
    });
    expect(rows[1].excerpt).toHaveLength(1000);
    const job = await jobOf(site.domainId);
    expect(job.status).toBe('collecting');
    expect(job.lease_until).toBeNull();
    expect(job.snapshots.map((r: { state: string }) => r.state)).toEqual(['stored', 'stored']);
    expect(job.counts).toMatchObject({
      redditFound: 9,
      redditKept: 2,
      citedFound: 1,
      citedKept: 1,
      failedSnapshots: 0,
    });
    // Kept posts: no fallback.
    expect(job.snapshots[0].fallback).toBeUndefined();
    expect(bd.serpCalls).toEqual([]);
    expect(await credits('listen')).toBe(10);

    // A second poll downloads nothing, adds no row and no spend.
    const downloads = bd.downloadCalls.length;
    expect(await pollJobs(bd, now)).toBe(0);
    expect(bd.downloadCalls).toHaveLength(downloads);
    expect(await postsOf(site.domainId)).toHaveLength(2);
    expect(await credits('listen')).toBe(10);
  });

  it('marks a failed snapshot and counts it', async () => {
    const { triggerJobs, pollJobs } = await modules();
    const site = await activeSite('failedsnap');
    await citedThread(site.domainId, 'aaa111');
    await addJob(site.domainId);
    const bd = new FakeBd();
    await triggerJobs(bd, now);
    bd.stateOf.set('snap-2', 'failed');
    bd.data.reddit_posts_keyword = [kwRec('new001', 'crm tools')];
    await pollJobs(bd, now);
    const job = await jobOf(site.domainId);
    expect(citedOf(job)?.state).toBe('failed');
    expect(job.counts.failedSnapshots).toBe(1);
    expect(bd.downloadCalls).toEqual(['snap-1']);
  });

  it('leaves the ref running when the download is not ready (202)', async () => {
    const { triggerJobs, pollJobs } = await modules();
    const site = await activeSite('notready');
    await citedThread(site.domainId, 'new001');
    await addJob(site.domainId);
    const bd = new FakeBd();
    await triggerJobs(bd, now);
    bd.failDownload = new VendorError('unavailable', 'not ready');
    expect(await pollJobs(bd, now)).toBe(0);
    const job = await jobOf(site.domainId);
    expect(citedOf(job)?.state).toBe('running');
    // No progress: the job steps aside for 5 minutes.
    expect(new Date(job.lease_until).getTime()).toBe(now.getTime() + 5 * 60_000);
    expect(await pollJobs(bd, new Date(now.getTime() + 2 * 60_000))).toBe(0);
    // A tick after the 5 minutes finds the data.
    bd.failDownload = null;
    bd.data.reddit_posts_url = [redditRec('new001')];
    // The cited collect and the keyword collect, which found nothing.
    expect(await pollJobs(bd, new Date(now.getTime() + 6 * 60_000))).toBe(2);
    expect(await postsOf(site.domainId)).toHaveLength(1);
  });

  it('counts the estimate of a download whose 2xx answer cannot be read, once', async () => {
    const { triggerJobs, pollJobs } = await modules();
    const site = await activeSite('unparse');
    await citedThread(site.domainId, 'aaa111');
    await addJob(site.domainId);
    const bd = new FakeBd();
    await triggerJobs(bd, now);
    bd.failDownload = new VendorError('other', 'brightdata download unparseable_response');
    await pollJobs(bd, now);
    const job = await jobOf(site.domainId);
    expect(citedOf(job)?.state).toBe('failed');
    // The estimates of the 2 refs: 10 topics x 9 keyword posts, and 5 cited threads.
    expect(await credits('listen')).toBe(95);
    await pollJobs(bd, new Date(now.getTime() + 10 * 60_000));
    expect(await credits('listen')).toBe(95);
  });

  it('counts nothing for a download that fails with another error', async () => {
    const { triggerJobs, pollJobs } = await modules();
    const site = await activeSite('badreq');
    await citedThread(site.domainId, 'aaa111');
    await addJob(site.domainId);
    const bd = new FakeBd();
    await triggerJobs(bd, now);
    bd.failDownload = new VendorError('other', 'brightdata download returned HTTP 400');
    await pollJobs(bd, now);
    expect(citedOf(await jobOf(site.domainId))?.state).toBe('failed');
    expect(await credits('listen')).toBe(0);
  });

  it('does not touch the comments ref', async () => {
    const { pollJobs } = await modules();
    const site = await activeSite('comments');
    await jobWithRefs(site.domainId, 'collecting', [
      { call: 'reddit_comments_url', snapshotId: 'c-1', state: 'running' },
    ]);
    const bd = new FakeBd();
    await pollJobs(bd, now);
    expect(bd.progressCalls).toEqual([]);
    expect((await jobOf(site.domainId)).snapshots[0].state).toBe('running');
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
    await citedThread(site.domainId, 'aaa111');
    await addJob(site.domainId);
    const bd = new FakeBd();
    await triggerJobs(bd, now);
    bd.failDownload = new VendorError('out_of_credits', 'no credits');
    await pollJobs(bd, now);
    expect(listenPaused(now)).toBe(true);
    expect(sendOpsAlert).toHaveBeenCalledTimes(1);
    const job = await jobOf(site.domainId);
    expect(citedOf(job)?.state).toBe('running');
    expect(job.lease_until).toBeNull();
  });
});
