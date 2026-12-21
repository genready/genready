import { randomBytes } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AiTrackingDb, DB_TESTS, OPEN_TIMEOUT_MS } from './helpers/aiTrackingDb';
import { DAY, FakeBd, VendorError, listenCollectKit } from './helpers/listenCollect';
import type { JobRefs } from '../services/listen/jobRefs';

/** The extra fields of a trigger: only the purpose. They cannot replace call, snapshotId or state. */
type TriggerExtra = NonNullable<NonNullable<Parameters<JobRefs['trigger']>[2]>['extra']>;
export const triggerExtraIsNarrow: TriggerExtra[] = [
  { purpose: 'fallback' },
  // @ts-expect-error state is set by the trigger, never by the caller.
  { state: 'stored' },
];

vi.mock('../services/opsAlert', () => ({ sendOpsAlert: vi.fn().mockResolvedValue(undefined) }));

/**
 * The Reddit path of Listen: the discover by keyword first, then the SERP fallback when it gave
 * no kept post.
 */
describe.skipIf(!DB_TESTS)('listen keyword path and SERP fallback', { timeout: 120_000 }, () => {
  const t = new AiTrackingDb('ai-listen-fallback');
  const week = '2031-03-10';
  const now = new Date(`${week}T10:00:00Z`);
  const k = listenCollectKit(t, week, now, `lf${randomBytes(3).toString('hex')}`);
  const { thread, activeSite, addJob, jobWithRefs, jobOf, postsOf, credits, citedThread } = k;
  const { redditRec, kwRec, dueRef, serpFinds } = k;

  beforeAll(() => t.open(), OPEN_TIMEOUT_MS);
  afterEach(async () => {
    const { resetListenPause } = await import('../services/listen/pause');
    resetListenPause();
    vi.unstubAllEnvs();
    await k.cleanup();
  });
  afterAll(async () => {
    await t.close();
  }, 60_000);

  async function modules() {
    const collect = await import('../services/listen/collect');
    const comments = await import('../services/listen/comments');
    return { ...collect, ...comments };
  }

  const keywordRef = (job: { snapshots: { call: string; fallback?: string }[] }) =>
    job.snapshots.find((r) => r.call === 'reddit_posts_keyword');
  const fallbackUrlRefs = (job: {
    snapshots: { call: string; purpose?: string; state: string }[];
  }) => job.snapshots.filter((r) => r.call === 'reddit_posts_url' && r.purpose === 'fallback');

  // --- keyword path ----------------------------------------------------------

  it('stores the keyword posts with the keyword of their input as topic, and makes no SERP call', async () => {
    const { triggerJobs, pollJobs } = await modules();
    const site = await activeSite('kwtopic');
    await addJob(site.domainId, ['crm tools', 'invoice software']);
    const bd = new FakeBd();
    bd.data.reddit_posts_keyword = [
      kwRec('kw0001', 'crm tools'),
      kwRec('kw0002', 'invoice software'),
      // A keyword that the job did not send: no topic is guessed.
      kwRec('kw0003', 'something else'),
      // No input at all, and the job has 2 keywords: no topic.
      redditRec('kw0004'),
    ];
    await triggerJobs(bd, now);
    expect(bd.triggers).toEqual([
      {
        dataset: 'reddit_posts_keyword',
        inputs: [
          { keyword: 'crm tools', date: 'Past week', num_of_posts: 9 },
          { keyword: 'invoice software', date: 'Past week', num_of_posts: 9 },
        ],
      },
    ]);
    expect(await pollJobs(bd, now)).toBe(1);
    expect((await postsOf(site.domainId)).map((r) => [r.url, r.topic])).toEqual([
      [thread('kw0001'), 'crm tools'],
      [thread('kw0002'), 'invoice software'],
      [thread('kw0003'), null],
      [thread('kw0004'), null],
    ]);
    const job = await jobOf(site.domainId);
    expect(keywordRef(job)).toEqual({
      call: 'reddit_posts_keyword',
      snapshotId: 'snap-1',
      state: 'stored',
    });
    expect(job.counts).toMatchObject({ redditFound: 4, redditKept: 4 });
    expect(bd.serpCalls).toEqual([]);
    // A second poll makes no SERP call either.
    await pollJobs(bd, new Date(now.getTime() + 10 * 60_000));
    expect(bd.serpCalls).toEqual([]);
    expect(bd.triggers).toHaveLength(1);
  });

  it('gives a post without input the keyword of a job with 1 keyword', async () => {
    const { triggerJobs, pollJobs } = await modules();
    const site = await activeSite('kwone');
    await addJob(site.domainId, ['crm tools']);
    const bd = new FakeBd();
    bd.data.reddit_posts_keyword = [redditRec('one001')];
    await triggerJobs(bd, now);
    await pollJobs(bd, now);
    expect((await postsOf(site.domainId)).map((r) => r.topic)).toEqual(['crm tools']);
  });

  it('keeps a keyword post only when it was posted in the last 7 days', async () => {
    const { triggerJobs, pollJobs } = await modules();
    const site = await activeSite('kwfresh');
    await addJob(site.domainId, ['crm tools']);
    const bd = new FakeBd();
    const daysAgo = (n: number) => new Date(now.getTime() - n * DAY).toISOString();
    bd.data.reddit_posts_keyword = [
      kwRec('new001', 'crm tools', { date_posted: daysAgo(6) }),
      kwRec('eight1', 'crm tools', { date_posted: daysAgo(8) }),
    ];
    await triggerJobs(bd, now);
    await pollJobs(bd, now);
    expect((await postsOf(site.domainId)).map((r) => r.url)).toEqual([thread('new001')]);
  });

  it('collects the AI-cited threads in their own collect by URL, marked cited', async () => {
    const { triggerJobs } = await modules();
    const site = await activeSite('kwcited');
    await citedThread(site.domainId, 'cit001');
    await addJob(site.domainId, ['crm tools']);
    const bd = new FakeBd();
    await triggerJobs(bd, now);
    expect(bd.triggers.map((x) => x.dataset)).toEqual(['reddit_posts_keyword', 'reddit_posts_url']);
    expect(bd.sent('reddit_posts_url')).toEqual([thread('cit001')]);
    const job = await jobOf(site.domainId);
    expect(job.snapshots).toEqual([
      { call: 'reddit_posts_keyword', snapshotId: 'snap-1', state: 'running' },
      {
        call: 'reddit_posts_url',
        purpose: 'cited',
        urls: [thread('cit001')],
        snapshotId: 'snap-2',
        state: 'running',
      },
    ]);
  });

  // --- fallback --------------------------------------------------------------

  it('runs the SERP fallback once when the keyword call gives 0 records, and stores the found posts', async () => {
    const { triggerJobs, pollJobs } = await modules();
    const site = await activeSite('fbzero');
    await addJob(site.domainId, ['crm tools', 'invoice software']);
    const bd = new FakeBd();
    bd.data.reddit_posts_keyword = [];
    serpFinds(bd, 'crm tools', ['fnd001']);
    serpFinds(bd, 'invoice software', ['fnd002', 'fnd001']);
    await triggerJobs(bd, now);
    expect(bd.serpCalls).toEqual([]);
    await pollJobs(bd, now);
    expect(bd.serpCalls).toEqual(['site:reddit.com crm tools', 'site:reddit.com invoice software']);
    expect(bd.count('reddit_posts_url')).toBe(1);
    expect(bd.sent('reddit_posts_url')).toEqual([thread('fnd001'), thread('fnd002')]);
    let job = await jobOf(site.domainId);
    expect(keywordRef(job)).toMatchObject({ state: 'stored', fallback: 'ended' });
    expect(fallbackUrlRefs(job)).toEqual([
      { call: 'reddit_posts_url', purpose: 'fallback', snapshotId: 'snap-2', state: 'running' },
    ]);
    expect(job.counts).toMatchObject({ redditFound: 0, redditKept: 0, redditLinks: 2 });
    expect(await credits('listen_serp')).toBe(2);

    // The next poll downloads the fallback collect. No SERP call and no trigger again.
    bd.data.reddit_posts_url = [
      redditRec('fnd001'),
      redditRec('fnd002', { date_posted: new Date(now.getTime() - 8 * DAY).toISOString() }),
    ];
    await pollJobs(bd, new Date(now.getTime() + 10 * 60_000));
    expect(bd.serpCalls).toHaveLength(2);
    expect(bd.count('reddit_posts_url')).toBe(1);
    // The 8-day-old post is dropped: the 7-day rule holds for the fallback too.
    expect((await postsOf(site.domainId)).map((r) => [r.url, r.topic])).toEqual([
      [thread('fnd001'), 'crm tools'],
    ]);
    job = await jobOf(site.domainId);
    expect(fallbackUrlRefs(job)[0].state).toBe('stored');
    expect(job.counts).toMatchObject({ fallbackFound: 2, fallbackKept: 1 });
    await pollJobs(bd, new Date(now.getTime() + 20 * 60_000));
    expect(bd.serpCalls).toHaveLength(2);
    expect(bd.count('reddit_posts_url')).toBe(1);
  });

  it('runs the fallback when every keyword post is dropped', async () => {
    const { triggerJobs, pollJobs } = await modules();
    const site = await activeSite('fbdrop');
    await addJob(site.domainId, ['crm tools']);
    const bd = new FakeBd();
    bd.data.reddit_posts_keyword = [kwRec('old001', 'crm tools', { date_posted: k.old })];
    serpFinds(bd, 'crm tools', ['fnd001']);
    await triggerJobs(bd, now);
    await pollJobs(bd, now);
    expect(bd.serpCalls).toEqual(['site:reddit.com crm tools']);
    expect(bd.sent('reddit_posts_url')).toEqual([thread('fnd001')]);
    expect((await jobOf(site.domainId)).counts).toMatchObject({ redditFound: 1, redditKept: 0 });
  });

  it('runs the fallback when the keyword snapshot fails', async () => {
    const { triggerJobs, pollJobs } = await modules();
    const site = await activeSite('fbfail');
    await addJob(site.domainId, ['crm tools']);
    const bd = new FakeBd();
    serpFinds(bd, 'crm tools', ['fnd001']);
    await triggerJobs(bd, now);
    bd.stateOf.set('snap-1', 'failed');
    await pollJobs(bd, now);
    expect(bd.serpCalls).toEqual(['site:reddit.com crm tools']);
    expect(bd.sent('reddit_posts_url')).toEqual([thread('fnd001')]);
    expect(keywordRef(await jobOf(site.domainId))).toMatchObject({
      state: 'failed',
      fallback: 'ended',
    });
  });

  it('runs the fallback when the keyword trigger fails for good', async () => {
    const { triggerJobs, pollJobs } = await modules();
    const site = await activeSite('fbtrig');
    await addJob(site.domainId, ['crm tools']);
    const bd = new FakeBd();
    bd.failTrigger.set('reddit_posts_keyword', new VendorError('other', 'bad request'));
    serpFinds(bd, 'crm tools', ['fnd001']);
    await triggerJobs(bd, now);
    let job = await jobOf(site.domainId);
    expect(job.status).toBe('collecting');
    expect(keywordRef(job)).toMatchObject({ snapshotId: null, state: 'failed', fallback: 'due' });
    await pollJobs(bd, now);
    expect(bd.serpCalls).toEqual(['site:reddit.com crm tools']);
    expect(bd.sent('reddit_posts_url')).toEqual([thread('fnd001')]);
    job = await jobOf(site.domainId);
    expect(keywordRef(job)).toMatchObject({ state: 'failed', fallback: 'ended' });
  });

  it('books the estimate of a keyword trigger whose 2xx answer cannot be read, and the fallback is due', async () => {
    const { triggerJobs } = await modules();
    const site = await activeSite('fbtrigparse');
    await citedThread(site.domainId, 'cit001');
    await addJob(site.domainId, ['crm tools']);
    const bd = new FakeBd();
    bd.failTrigger.set(
      'reddit_posts_keyword',
      new VendorError('other', 'brightdata trigger unparseable_response'),
    );
    await triggerJobs(bd, now);
    const job = await jobOf(site.domainId);
    expect(keywordRef(job)).toMatchObject({ state: 'failed', fallback: 'due' });
    // 10 topics x 9 posts: the estimate of the keyword request, booked once.
    expect(await credits('listen')).toBe(90);
    bd.failTrigger.set(
      'reddit_posts_url',
      new VendorError('other', 'brightdata trigger unparseable_response'),
    );
    await t.pool.query(`UPDATE ai_listen_jobs SET status = 'waiting' WHERE domain_id = $1`, [
      site.domainId,
    ]);
    // A restart triggers nothing again, so it books nothing again.
    await triggerJobs(bd, now);
    expect(await credits('listen')).toBe(90);
  });

  it('books the estimate of a cited trigger whose 2xx answer cannot be read; another error books nothing', async () => {
    const { triggerJobs } = await modules();
    const a = await activeSite('fbcitparse');
    await citedThread(a.domainId, 'cit001');
    await addJob(a.domainId, ['crm tools']);
    const bd = new FakeBd();
    bd.failTrigger.set(
      'reddit_posts_url',
      new VendorError('other', 'brightdata trigger unparseable_response'),
    );
    await triggerJobs(bd, now);
    // The 5 cited threads of the estimate.
    expect(await credits('listen')).toBe(5);
    const b = await activeSite('fbcitbad');
    await citedThread(b.domainId, 'cit002');
    await addJob(b.domainId, ['crm tools']);
    bd.failTrigger.set('reddit_posts_url', new VendorError('other', 'bad request'));
    await triggerJobs(bd, now);
    expect(await credits('listen')).toBe(5);
  });

  it('starts the fallback when the keyword trigger is still busy 1 hour after the job was made', async () => {
    const { triggerJobs, pollJobs } = await modules();
    const site = await activeSite('fbbusy');
    await jobWithRefs(site.domainId, 'waiting', [], new Date(now.getTime() - 30 * 60_000));
    const bd = new FakeBd();
    bd.failTrigger.set('reddit_posts_keyword', new VendorError('unavailable', 'busy'));
    serpFinds(bd, 'crm tools', ['fnd001']);
    // 30 minutes old: the job waits for the keyword call.
    await triggerJobs(bd, now);
    expect((await jobOf(site.domainId)).status).toBe('waiting');
    expect(bd.serpCalls).toEqual([]);
    // 61 minutes old: the keyword call is given up, with no spend, and the fallback is due.
    const later = new Date(now.getTime() + 31 * 60_000);
    await triggerJobs(bd, later);
    const job = await jobOf(site.domainId);
    expect(job.status).toBe('collecting');
    expect(keywordRef(job)).toMatchObject({ snapshotId: null, state: 'failed', fallback: 'due' });
    expect(await credits('listen')).toBe(0);
    await pollJobs(bd, later);
    expect(bd.sent('reddit_posts_url')).toEqual([thread('fnd001')]);
  });

  it('ends the fallback without a trigger when SERP finds no thread, and the job moves on', async () => {
    const { pollJobs, finishCollectedJobs } = await modules();
    const site = await activeSite('fbnone');
    await jobWithRefs(site.domainId, 'collecting', [dueRef()]);
    const bd = new FakeBd();
    await pollJobs(bd, now);
    expect(bd.serpCalls).toEqual(['site:reddit.com crm tools']);
    expect(bd.triggers).toEqual([]);
    const job = await jobOf(site.domainId);
    expect(keywordRef(job)).toMatchObject({ fallback: 'ended' });
    expect(job.counts).toMatchObject({ fallback: 'no_links' });
    await finishCollectedJobs(bd, null, now);
    expect((await jobOf(site.domainId)).status).toBe('done');
  });

  it('a restart in the middle of the fallback makes no second SERP call for a stored keyword and no second trigger', async () => {
    const { pollJobs } = await modules();
    const site = await activeSite('fbrestart');
    await jobWithRefs(site.domainId, 'collecting', [dueRef()], now, ['crm tools', 'billing app']);
    const bd = new FakeBd();
    serpFinds(bd, 'crm tools', ['fnd001']);
    serpFinds(bd, 'billing app', ['fnd002']);
    bd.failSerp.set('billing app', new VendorError('unavailable', 'down'));
    await pollJobs(bd, now);
    let job = await jobOf(site.domainId);
    expect(keywordRef(job)).toMatchObject({ fallback: 'due' });
    expect(bd.triggers).toEqual([]);
    // The stored SERP ref moved the job on: it is released, not deferred.
    expect(job.lease_until).toBeNull();
    bd.failSerp.clear();
    await pollJobs(bd, new Date(now.getTime() + 2 * 60_000));
    expect(bd.serpCalls.filter((q) => q.includes('crm tools'))).toHaveLength(1);
    expect(bd.serpCalls.filter((q) => q.includes('billing app'))).toHaveLength(2);
    expect(bd.sent('reddit_posts_url')).toEqual([thread('fnd001'), thread('fnd002')]);
    // Later ticks: the fallback collect exists, so no SERP call and no trigger.
    bd.state = 'running';
    await pollJobs(bd, new Date(now.getTime() + 10 * 60_000));
    expect(bd.serpCalls).toHaveLength(3);
    expect(bd.count('reddit_posts_url')).toBe(1);
    job = await jobOf(site.domainId);
    expect(fallbackUrlRefs(job)).toHaveLength(1);
    expect(await credits('listen_serp')).toBe(2);
  });

  it('makes no SERP call and no trigger when the fallback collect exists', async () => {
    const { pollJobs } = await modules();
    const site = await activeSite('fbexists');
    // A ref state that only a crash could leave: still due, but the fallback collect was stored.
    await jobWithRefs(site.domainId, 'collecting', [
      dueRef(),
      { call: 'reddit_posts_url', purpose: 'fallback', snapshotId: 'f-1', state: 'stored' },
    ]);
    const bd = new FakeBd();
    serpFinds(bd, 'crm tools', ['fnd001']);
    await pollJobs(bd, now);
    expect(bd.serpCalls).toEqual([]);
    expect(bd.triggers).toEqual([]);
    expect(keywordRef(await jobOf(site.domainId))).toMatchObject({ fallback: 'ended' });
  });

  it('skips the fallback at the cap and goes on with what the job has', async () => {
    const { pollJobs, finishCollectedJobs } = await modules();
    const site = await activeSite('fbcap');
    await jobWithRefs(site.domainId, 'collecting', [dueRef()]);
    await t.pool.query(
      `INSERT INTO ai_spend_daily (day, kind, credits) VALUES ($1, 'listen', $2)`,
      [week, 100_000_000],
    );
    const bd = new FakeBd();
    serpFinds(bd, 'crm tools', ['fnd001']);
    await pollJobs(bd, now);
    expect(bd.serpCalls).toEqual([]);
    expect(bd.triggers).toEqual([]);
    const job = await jobOf(site.domainId);
    expect(keywordRef(job)).toMatchObject({ fallback: 'ended' });
    expect(job.counts).toMatchObject({ fallback: 'capped' });
    await finishCollectedJobs(bd, null, now);
    expect((await jobOf(site.domainId)).status).toBe('done');
  });

  it('does not trigger the fallback collect when its links do not fit under the cap, and the job goes on', async () => {
    const { pollJobs, finishCollectedJobs } = await modules();
    const { listenLimits } = await import('../services/listen/config');
    const limits = listenLimits();
    const site = await activeSite('fbroom');
    await jobWithRefs(site.domainId, 'collecting', [dueRef()]);
    // Room for the 1 SERP call and 2 records: not for the 5 found threads.
    const roomUsd = (1 * limits.usdPer1kSerp + 2 * limits.usdPer1kRecords) / 1000;
    await t.pool.query(
      `INSERT INTO ai_spend_daily (day, kind, credits) VALUES ($1, 'listen', $2)`,
      [week, Math.floor(((limits.capUsd - roomUsd) / limits.usdPer1kRecords) * 1000)],
    );
    const bd = new FakeBd();
    serpFinds(bd, 'crm tools', ['fnd001', 'fnd002', 'fnd003', 'fnd004', 'fnd005']);
    await pollJobs(bd, now);
    expect(bd.serpCalls).toEqual(['site:reddit.com crm tools']);
    expect(bd.triggers).toEqual([]);
    const job = await jobOf(site.domainId);
    expect(keywordRef(job)).toMatchObject({ fallback: 'ended' });
    expect(job.counts).toMatchObject({ fallback: 'no_room', redditLinks: 5 });
    // A later poll makes no call: the fallback has ended.
    await pollJobs(bd, new Date(now.getTime() + 10 * 60_000));
    expect(bd.serpCalls).toHaveLength(1);
    expect(bd.triggers).toEqual([]);
    await finishCollectedJobs(bd, null, now);
    expect((await jobOf(site.domainId)).status).toBe('done');
  });

  it('gives up a fallback keyword whose SERP call is down for an hour after the fallback started', async () => {
    const { pollJobs } = await modules();
    const site = await activeSite('fbgiveup');
    // The job is 3 hours old: the give-up clock starts when the fallback became due.
    await jobWithRefs(
      site.domainId,
      'collecting',
      [dueRef()],
      new Date(now.getTime() - 3 * 3_600_000),
      ['crm tools', 'billing app'],
    );
    const bd = new FakeBd();
    serpFinds(bd, 'crm tools', ['fnd001']);
    bd.failSerp.set('billing app', new VendorError('rate_limited', 'slow down'));
    await pollJobs(bd, now);
    expect(keywordRef(await jobOf(site.domainId))).toMatchObject({ fallback: 'due' });
    expect(bd.triggers).toEqual([]);
    await pollJobs(bd, new Date(now.getTime() + 2 * 3_600_000));
    expect(bd.sent('reddit_posts_url')).toEqual([thread('fnd001')]);
    expect(keywordRef(await jobOf(site.domainId))).toMatchObject({ fallback: 'ended' });
  });

  it('runs the fallback for at most 3 jobs in one poll, and releases the others for the next tick', async () => {
    const { pollJobs } = await modules();
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) {
      const site = await activeSite(`fbmany${i}`);
      await jobWithRefs(site.domainId, 'collecting', [dueRef()], now, [`many topic ${i}`]);
      ids.push(site.domainId);
    }
    const bd = new FakeBd();
    await pollJobs(bd, now);
    // 1 keyword per job: 1 SERP call for each job whose fallback ran.
    expect(bd.serpCalls).toHaveLength(3);
    const due = [];
    for (const id of ids) {
      const job = await jobOf(id);
      if (keywordRef(job)?.fallback === 'due') due.push(job);
    }
    expect(due).toHaveLength(2);
    // Released, not deferred: the next tick takes them.
    for (const job of due) expect(job.lease_until).toBeNull();
    await pollJobs(bd, new Date(now.getTime() + 2 * 60_000));
    expect(bd.serpCalls).toHaveLength(5);
  });

  it('ends the fallback when its collect trigger is still busy 1 hour after the fallback became due', async () => {
    const { pollJobs, finishCollectedJobs } = await modules();
    const site = await activeSite('fbtrigdown');
    await jobWithRefs(site.domainId, 'collecting', [dueRef()]);
    const bd = new FakeBd();
    serpFinds(bd, 'crm tools', ['fnd001']);
    bd.failTrigger.set('reddit_posts_url', new VendorError('unavailable', 'busy'));
    // Within the hour: the fallback waits for the trigger.
    await pollJobs(bd, now);
    expect(keywordRef(await jobOf(site.domainId))).toMatchObject({ fallback: 'due' });
    // After the hour: the fallback ends with no trigger and no spend, and the job goes on.
    const later = new Date(now.getTime() + 61 * 60_000);
    await pollJobs(bd, later);
    const job = await jobOf(site.domainId);
    expect(keywordRef(job)).toMatchObject({ fallback: 'ended' });
    expect(job.counts).toMatchObject({ fallback: 'trigger_down' });
    expect(bd.triggers).toEqual([]);
    expect(await credits('listen')).toBe(0);
    await finishCollectedJobs(bd, null, later);
    expect((await jobOf(site.domainId)).status).toBe('done');
  });

  it('does not collect again the threads that the cited collect asked for or that the job stored', async () => {
    const { pollJobs } = await modules();
    const site = await activeSite('fbdedupe');
    const cited = {
      call: 'reddit_posts_url',
      purpose: 'cited',
      snapshotId: 'c-1',
      state: 'running',
      urls: [thread('cit001')],
    };
    await jobWithRefs(site.domainId, 'collecting', [dueRef(), cited]);
    await t.pool.query(
      `INSERT INTO ai_listen_posts (domain_id, week_start, source, url, topic)
       VALUES ($1, $2, 'reddit', $3, 'crm tools')`,
      [site.domainId, week, thread('kept01')],
    );
    const bd = new FakeBd();
    bd.datasetOf.set('c-1', 'reddit_posts_url');
    bd.stateOf.set('c-1', 'running');
    serpFinds(bd, 'crm tools', ['cit001', 'kept01', 'fnd001']);
    await pollJobs(bd, now);
    expect(bd.sent('reddit_posts_url')).toEqual([thread('fnd001')]);
  });

  it('ends the fallback with no trigger when every found thread is one the job has', async () => {
    const { pollJobs } = await modules();
    const site = await activeSite('fbdedupe2');
    const cited = {
      call: 'reddit_posts_url',
      purpose: 'cited',
      snapshotId: 'c-1',
      state: 'stored',
      urls: [thread('cit001')],
    };
    await jobWithRefs(site.domainId, 'collecting', [dueRef(), cited]);
    const bd = new FakeBd();
    serpFinds(bd, 'crm tools', ['cit001']);
    await pollJobs(bd, now);
    expect(bd.triggers).toEqual([]);
    expect((await jobOf(site.domainId)).counts).toMatchObject({ fallback: 'no_links' });
  });

  it('does not pick the cards while the fallback is due', async () => {
    const { finishCollectedJobs } = await modules();
    const site = await activeSite('fbwait');
    await jobWithRefs(site.domainId, 'collecting', [dueRef()]);
    const bd = new FakeBd();
    expect(await finishCollectedJobs(bd, null, now)).toBe(0);
    const job = await jobOf(site.domainId);
    expect(job.status).toBe('collecting');
    expect(bd.serpCalls).toEqual([]);
  });

  it('on an inactive site ends the fallback with no call, and still stores the running cited collect', async () => {
    const { pollJobs } = await modules();
    const site = await activeSite('fbinactive');
    await t.pool.query('UPDATE domains SET paused_at = NOW() WHERE id = $1', [site.domainId]);
    const cited = {
      call: 'reddit_posts_url',
      purpose: 'cited',
      snapshotId: 'c-1',
      state: 'running',
    };
    await jobWithRefs(site.domainId, 'collecting', [dueRef(), cited]);
    const bd = new FakeBd();
    serpFinds(bd, 'crm tools', ['fnd001']);
    bd.datasetOf.set('c-1', 'reddit_posts_url');
    bd.stateOf.set('c-1', 'running');
    await pollJobs(bd, now);
    expect(bd.serpCalls).toEqual([]);
    expect(bd.triggers).toEqual([]);
    let job = await jobOf(site.domainId);
    expect(job.status).toBe('collecting');
    expect(keywordRef(job)).toMatchObject({ fallback: 'ended' });
    expect(job.counts).toMatchObject({ fallback: 'site_inactive' });
    // The cited collect is billed: a later poll still reads it and counts its records.
    bd.stateOf.delete('c-1');
    bd.data.reddit_posts_url = [redditRec('cit001')];
    await pollJobs(bd, new Date(now.getTime() + 10 * 60_000));
    job = await jobOf(site.domainId);
    expect(job.snapshots.find((r: { snapshotId: string }) => r.snapshotId === 'c-1').state).toBe(
      'stored',
    );
    expect(await credits('listen')).toBe(1);
    expect(bd.serpCalls).toEqual([]);
  });

  it('counts the reserves of the open jobs before the fallback collect: no room, no trigger', async () => {
    const { pollJobs } = await modules();
    const { listenLimits } = await import('../services/listen/config');
    const { jobEstimate } = await import('../services/listen/jobs');
    const limits = listenLimits();
    const site = await activeSite('fbreserve');
    const other = await activeSite('fbreserve2');
    await jobWithRefs(site.domainId, 'collecting', [dueRef()]);
    await jobWithRefs(other.domainId, 'waiting', [
      { call: 'reddit_posts_keyword', snapshotId: 'o-1', state: 'running' },
    ]);
    const { rows } = await t.pool.query<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM ai_listen_jobs WHERE status IN ('waiting', 'collecting')`,
    );
    const open = rows[0].n;
    const est = jobEstimate(false);
    const usd = (records: number, serp: number) =>
      (records * limits.usdPer1kRecords + serp * limits.usdPer1kSerp) / 1000;
    // Room for the 1 SERP call, the 5 links and the reserves of all open jobs but one. The ledger
    // alone leaves room for the links: only the reserves make it too small.
    const roomUsd = usd(5 + est.records * (open - 1), 1 + est.serp * (open - 1));
    await t.pool.query(
      `INSERT INTO ai_spend_daily (day, kind, credits) VALUES ($1, 'listen', $2)`,
      [week, Math.floor(((limits.capUsd - roomUsd) / limits.usdPer1kRecords) * 1000)],
    );
    const bd = new FakeBd();
    serpFinds(bd, 'crm tools', ['fnd001', 'fnd002', 'fnd003', 'fnd004', 'fnd005']);
    await pollJobs(bd, now);
    expect(bd.serpCalls).toEqual(['site:reddit.com crm tools']);
    expect(bd.count('reddit_posts_url')).toBe(0);
    expect((await jobOf(site.domainId)).counts).toMatchObject({ fallback: 'no_room' });
  });

  it('expireJobs counts the estimate of a running fallback collect: 90 records', async () => {
    const { expireJobs } = await import('../services/listen/jobs');
    const site = await activeSite('fbexpire');
    await jobWithRefs(
      site.domainId,
      'collecting',
      [
        { ...dueRef(), fallback: 'ended' },
        { call: 'reddit_posts_url', purpose: 'cited', snapshotId: 'c-1', state: 'running' },
        { call: 'reddit_posts_url', purpose: 'fallback', snapshotId: 'f-1', state: 'running' },
      ],
      new Date(now.getTime() - 8 * 3_600_000),
    );
    await expireJobs(now);
    // 5 cited threads and 90 found threads.
    expect(await credits('listen')).toBe(95);
  });
});
