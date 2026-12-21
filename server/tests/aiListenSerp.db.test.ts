import { randomBytes } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AiTrackingDb, DB_TESTS, OPEN_TIMEOUT_MS } from './helpers/aiTrackingDb';
import { FakeBd, VendorError, listenCollectKit } from './helpers/listenCollect';

vi.mock('../services/opsAlert', () => ({ sendOpsAlert: vi.fn().mockResolvedValue(undefined) }));

/**
 * The SERP paths of Listen: the Reddit threads of the fallback and the X posts, found with Google
 * through Bright Data. When the fallback runs is in aiListenFallback.db.test.ts.
 */
describe.skipIf(!DB_TESTS)('listen SERP discovery on a real database', { timeout: 120_000 }, () => {
  const t = new AiTrackingDb('ai-listen-serp');
  const week = '2031-03-10';
  const now = new Date(`${week}T10:00:00Z`);
  const k = listenCollectKit(t, week, now, `ls${randomBytes(3).toString('hex')}`);
  const { thread, activeSite, addJob, jobWithRefs, jobOf, postsOf, credits, citedThread } = k;
  const { redditRec, xRec, serpFinds, dueRef } = k;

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

  const modules = () => import('../services/listen/collect');
  const ids = (prefix: string, n: number) =>
    Array.from({ length: n }, (_, i) => `${prefix}${String(i).padStart(3, '0')}`);

  // --- Reddit fallback -------------------------------------------------------

  it('keeps only thread links, at most 9 per keyword, each thread once across keywords', async () => {
    const { pollJobs } = await modules();
    const site = await activeSite('rlinks');
    await jobWithRefs(site.domainId, 'collecting', [dueRef()], now, [
      'crm tools',
      'invoice software',
    ]);
    const bd = new FakeBd();
    serpFinds(bd, 'crm tools', ids('aa', 11), [
      'https://www.reddit.com/r/somesub/',
      'https://www.reddit.com/user/someone/',
      'https://example.com/page',
    ]);
    // aa000 was found by the first keyword: it is not stored again for the second.
    serpFinds(bd, 'invoice software', ['aa000', 'bb000']);
    await pollJobs(bd, now);
    const job = await jobOf(site.domainId);
    const serp = job.snapshots.filter((r: { call: string }) => r.call === 'serp');
    expect(serp.map((r: { source: string; keyword: string }) => [r.source, r.keyword])).toEqual([
      ['reddit', 'crm tools'],
      ['reddit', 'invoice software'],
    ]);
    expect(serp[0].urls).toEqual(ids('aa', 9).map(thread));
    expect(serp[1].urls).toEqual([thread('bb000')]);
    expect(bd.sent('reddit_posts_url')).toEqual([...ids('aa', 9).map(thread), thread('bb000')]);
    expect(job.counts.redditLinks).toBe(10);
    // 1 SERP call for each keyword, counted in the ledger.
    expect(await credits('listen_serp')).toBe(2);
  });

  it('sends at most 90 found threads in all', async () => {
    const { pollJobs } = await modules();
    const site = await activeSite('rtotal');
    const topics = Array.from({ length: 11 }, (_, i) => `topic ${i}`);
    await jobWithRefs(site.domainId, 'collecting', [dueRef()], now, topics);
    const bd = new FakeBd();
    topics.forEach((topic, i) => serpFinds(bd, topic, ids(`t${i}x`, 9)));
    await pollJobs(bd, now);
    expect(bd.sent('reddit_posts_url')).toHaveLength(90);
    expect(await credits('listen_serp')).toBe(11);
  });

  it('gives a post the keyword of the SERP ref that found it, and a cited-only post no topic', async () => {
    const { pollJobs } = await modules();
    const site = await activeSite('rtopic');
    await citedThread(site.domainId, 'cit001');
    const cited = {
      call: 'reddit_posts_url',
      purpose: 'cited',
      snapshotId: 'c-1',
      state: 'running',
    };
    await jobWithRefs(site.domainId, 'collecting', [dueRef(), cited], now, [
      'crm tools',
      'invoice software',
    ]);
    const bd = new FakeBd();
    serpFinds(bd, 'crm tools', ['fnd001']);
    serpFinds(bd, 'invoice software', ['fnd002']);
    bd.datasetOf.set('c-1', 'reddit_posts_url');
    bd.stateOf.set('c-1', 'running');
    await pollJobs(bd, now);
    // The fallback collect only holds the found threads. The cited threads have their own.
    expect(bd.sent('reddit_posts_url')).toEqual([thread('fnd001'), thread('fnd002')]);
    bd.stateOf.delete('c-1');
    bd.data.reddit_posts_url = [redditRec('fnd001'), redditRec('fnd002'), redditRec('cit001')];
    await pollJobs(bd, new Date(now.getTime() + 10 * 60_000));
    const rows = await postsOf(site.domainId);
    expect(rows.map((r) => [r.url, r.topic])).toEqual([
      [thread('cit001'), null],
      [thread('fnd001'), 'crm tools'],
      [thread('fnd002'), 'invoice software'],
    ]);
  });

  it('counts 1 SERP call for a Reddit SERP answer that cannot be read', async () => {
    const { pollJobs } = await modules();
    const site = await activeSite('rparse');
    await jobWithRefs(site.domainId, 'collecting', [dueRef()]);
    const bd = new FakeBd();
    bd.failSerp.set('crm tools', new VendorError('other', 'brightdata serp unparseable_response'));
    await pollJobs(bd, now);
    const job = await jobOf(site.domainId);
    expect(job.snapshots).toContainEqual({
      call: 'serp',
      source: 'reddit',
      snapshotId: null,
      state: 'failed',
      keyword: 'crm tools',
    });
    expect(job.counts).toMatchObject({ fallback: 'no_links' });
    expect(await credits('listen_serp')).toBe(1);
  });

  it('makes no X SERP call once the X collect by URL has started: its links would never be collected', async () => {
    vi.stubEnv('LISTEN_X_ENABLED', '1');
    vi.stubEnv('BRIGHTDATA_SERP_ZONE', 'zone1');
    const { triggerJobs } = await modules();
    const site = await activeSite('urlfirst');
    // A restart after the X collect started, before the SERP ref of 'invoice software' was saved.
    await k.jobWithRefs(
      site.domainId,
      'waiting',
      [
        { call: 'reddit_posts_keyword', snapshotId: 'k-1', state: 'running' },
        { call: 'x_posts_url', snapshotId: 'x-1', state: 'running' },
      ],
      now,
      ['crm tools', 'invoice software'],
    );
    const bd = new FakeBd();
    await triggerJobs(bd, now);
    expect(bd.serpCalls).toEqual([]);
    expect(bd.triggers).toEqual([]);
    expect(await credits('listen_serp')).toBe(0);
    expect((await jobOf(site.domainId)).status).toBe('collecting');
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
    bd.serpAnswers.set('site:x.com crm tools', {
      organic: [
        { link: 'https://x.com/someone' },
        ...links.map((link) => ({ link })),
        { link: 'https://example.com/page' },
      ],
    });
    bd.serpAnswers.set('site:x.com invoice software', {
      organic: [{ link: 'https://twitter.com/zed/status/555' }],
    });
    await triggerJobs(bd, now);
    expect(bd.serpCalls.filter((q) => q.startsWith('site:x.com'))).toEqual([
      'site:x.com crm tools',
      'site:x.com invoice software',
      'site:x.com billing app',
    ]);
    // 3 X calls. Reddit makes none: its posts come from the discover by keyword.
    expect(await credits('listen_serp')).toBe(3);
    expect(bd.count('x_posts_url')).toBe(1);
    expect(bd.sent('x_posts_url')).toEqual([...links.slice(0, 6), 'https://x.com/zed/status/555']);
    const job = await jobOf(site.domainId);
    expect(job.counts.serpLinks).toBe(7);
    expect(
      job.snapshots
        .filter((r: { call: string; source: string }) => r.call === 'serp' && r.source === 'x')
        .map((r: { keyword: string }) => r.keyword),
    ).toEqual(['crm tools', 'invoice software', 'billing app']);

    bd.data.x_posts_url = [
      xRec('user0', '100'),
      xRec('user1', '101', { date_posted: k.old }),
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

  it('with X off, makes no X SERP call', async () => {
    const { triggerJobs } = await modules();
    const site = await activeSite('xoff');
    await addJob(site.domainId);
    const bd = new FakeBd();
    await triggerJobs(bd, now);
    expect(bd.serpCalls.filter((q) => q.startsWith('site:x.com'))).toEqual([]);
    expect(bd.count('x_posts_url')).toBe(0);
  });

  it('keeps the X links of the other keywords when one SERP call fails, and never repeats a stored SERP call', async () => {
    vi.stubEnv('LISTEN_X_ENABLED', '1');
    vi.stubEnv('BRIGHTDATA_SERP_ZONE', 'zone1');
    const { triggerJobs } = await modules();
    const site = await activeSite('serperr');
    await addJob(site.domainId, ['crm tools', 'invoice software', 'billing app']);
    const bd = new FakeBd();
    bd.serpAnswers.set('site:x.com crm tools', {
      organic: [{ link: 'https://x.com/a/status/1' }],
    });
    bd.serpAnswers.set('site:x.com billing app', {
      organic: [{ link: 'https://x.com/b/status/2' }],
    });
    bd.failSerp.set('site:x.com invoice software', new VendorError('unavailable', 'down'));
    await triggerJobs(bd, now);
    // The job waits for the failed keyword. The good ones are stored and counted.
    let job = await jobOf(site.domainId);
    expect(job.status).toBe('waiting');
    expect(await credits('listen_serp')).toBe(2);
    bd.failSerp.clear();
    bd.serpAnswers.set('site:x.com invoice software', {
      organic: [{ link: 'https://x.com/c/status/3' }],
    });
    await triggerJobs(bd, now);
    expect(bd.serpCalls.filter((q) => q === 'site:x.com crm tools')).toHaveLength(1);
    expect(bd.serpCalls.filter((q) => q === 'site:x.com invoice software')).toHaveLength(2);
    job = await jobOf(site.domainId);
    expect(job.status).toBe('collecting');
    expect([...bd.sent('x_posts_url')].sort()).toEqual([
      'https://x.com/a/status/1',
      'https://x.com/b/status/2',
      'https://x.com/c/status/3',
    ]);
  });

  it('gives up a keyword whose SERP call is down for an hour, so the job is not held back', async () => {
    vi.stubEnv('LISTEN_X_ENABLED', '1');
    vi.stubEnv('BRIGHTDATA_SERP_ZONE', 'zone1');
    const { triggerJobs } = await modules();
    const site = await activeSite('serpdown');
    await addJob(site.domainId, ['crm tools']);
    const bd = new FakeBd();
    bd.failSerp.set('site:x.com', new VendorError('rate_limited', 'slow down'));
    await triggerJobs(bd, now);
    expect((await jobOf(site.domainId)).status).toBe('waiting');
    await triggerJobs(bd, new Date(now.getTime() + 2 * 3_600_000));
    expect((await jobOf(site.domainId)).status).toBe('collecting');
    expect(bd.count('x_posts_url')).toBe(0);
  });

  it('drops an X keyword whose SERP call fails with a permanent error and goes on', async () => {
    vi.stubEnv('LISTEN_X_ENABLED', '1');
    vi.stubEnv('BRIGHTDATA_SERP_ZONE', 'zone1');
    const { triggerJobs } = await modules();
    const site = await activeSite('serpother');
    await addJob(site.domainId, ['crm tools', 'invoice software']);
    const bd = new FakeBd();
    bd.serpAnswers.set('site:x.com invoice software', {
      organic: [{ link: 'https://x.com/c/status/3' }],
    });
    bd.failSerp.set('site:x.com crm tools', new VendorError('other', 'bad'));
    await triggerJobs(bd, now);
    const job = await jobOf(site.domainId);
    expect(job.status).toBe('collecting');
    expect(job.counts.serpLinks).toBe(1);
    // 1 good X call. A failed call that is not unparseable is free.
    expect(await credits('listen_serp')).toBe(1);
  });

  it('counts 1 SERP call for an X SERP answer that cannot be read', async () => {
    vi.stubEnv('LISTEN_X_ENABLED', '1');
    vi.stubEnv('BRIGHTDATA_SERP_ZONE', 'zone1');
    const { triggerJobs } = await modules();
    const site = await activeSite('serpparse');
    await addJob(site.domainId, ['crm tools', 'invoice software']);
    const bd = new FakeBd();
    bd.failSerp.set(
      'site:x.com crm tools',
      new VendorError('other', 'brightdata serp unparseable_response'),
    );
    await triggerJobs(bd, now);
    const job = await jobOf(site.domainId);
    expect(job.snapshots).toContainEqual({
      call: 'serp',
      source: 'x',
      snapshotId: null,
      state: 'failed',
      keyword: 'crm tools',
    });
    // The failed X keyword and the good one, which found nothing.
    expect(await credits('listen_serp')).toBe(2);
  });
});
