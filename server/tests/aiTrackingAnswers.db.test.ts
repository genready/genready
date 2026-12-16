import { describe, it, expect, beforeAll, afterEach, afterAll, vi } from 'vitest';
import { randomInt } from 'node:crypto';
import type { VendorAnswer } from '../services/aiTracking/vendors/types';
import {
  AiTrackingDb,
  DB_TESTS,
  OPEN_TIMEOUT_MS,
  TASK_ID,
  type Site,
} from './helpers/aiTrackingDb';

/**
 * The SQL of answers.ts that the mocked suite cannot prove. See
 * helpers/aiTrackingDb.ts for the guard and the lock. Each test charges on its
 * own day in a random far-future year, so no other run reads or writes the same
 * ledger row. The year range is not used by aiTrackingSpend.db.test.ts.
 */
const YEAR = randomInt(2200, 2900);
const LONG_TEXT = `GenReady checks a site. ${'It reads every page of it. '.repeat(10)}`;

describe.skipIf(!DB_TESTS)('ai tracking answers on a real database', { timeout: 60_000 }, () => {
  const t = new AiTrackingDb('ai-answer-db');
  let answers: typeof import('../services/aiTracking/answers');
  let site: Site;
  let day = 0;

  beforeAll(async () => {
    await t.open();
    answers = await import('../services/aiTracking/answers');
    site = await t.site('main');
  }, OPEN_TIMEOUT_MS);
  afterEach(() => t.settleRuns());
  afterAll(async () => {
    if (t.pool) {
      await t.pool.query('DELETE FROM ai_spend_daily WHERE day >= $1 AND day < $2', [
        `${YEAR}-01-01`,
        `${YEAR + 1}-01-01`,
      ]);
    }
    await t.close();
  }, 60_000);

  const newDay = () => new Date(Date.UTC(YEAR, 0, ++day, 12));
  const ledger = async (now: Date) =>
    (
      await t.pool.query('SELECT kind, credits FROM ai_spend_daily WHERE day = $1 ORDER BY kind', [
        now.toISOString().slice(0, 10),
      ])
    ).rows;
  const url = (path: string) => `https://${t.sourceHost}/${path}`;
  const source = (position: number, path: string, label: string | null = null) => ({
    position,
    url: url(path),
    label,
  });
  const answer = (over: Partial<VendorAnswer> = {}): VendorAnswer => ({
    text: LONG_TEXT,
    sources: [],
    entities: [],
    aioPresent: null,
    creditsCharged: 5,
    ...over,
  });
  const cited = async (runId: string) =>
    (
      await t.pool.query(
        `SELECT c.position, s.url, s.host, s.first_label FROM ai_answer_sources c
         JOIN ai_source_urls s ON s.id = c.source_url_id WHERE c.run_id = $1 ORDER BY c.position`,
        [runId],
      )
    ).rows;

  it('recordAnswer stores each source URL once across answers', async () => {
    const now = newDay();
    const [a, b] = [await t.submittedRun(site.domainId), await t.submittedRun(site.domainId)];
    const context = { domainId: site.domainId, runDate: '2001-01-01', kind: 'track' };
    const first = answer({
      sources: [source(1, 'x#top', 'X'), source(2, 'y'), source(3, 'x', 'again')],
      entities: ['GenReady', 'a "quoted", {odd} name'],
    });
    expect(await answers.recordAnswer(a, TASK_ID, first, now)).toEqual(context);
    const second = answer({
      sources: [
        source(1, 'x', 'other'),
        { position: 2, url: `https://www.${site.hostname}/page`, label: null },
      ],
    });
    expect(await answers.recordAnswer(b, TASK_ID, second, now)).toEqual(context);

    const x = { url: url('x'), host: t.sourceHost, first_label: 'X' };
    expect(await cited(a)).toEqual([
      { position: 1, ...x },
      { position: 2, url: url('y'), host: t.sourceHost, first_label: null },
      { position: 3, ...x },
    ]);
    expect((await cited(b))[0]).toEqual({ position: 1, ...x });
    const { rows } = await t.pool.query('SELECT 1 FROM ai_source_urls WHERE url = $1', [url('x')]);
    expect(rows).toHaveLength(1);

    expect(await t.row(a)).toMatchObject({
      status: 'done',
      completed_at: now,
      credits_charged: 5,
      credits_reserved: 0,
      mentioned: true,
      cited: false,
      aio_present: null,
      empty_answer: false,
      source_count: 3,
      entities: ['GenReady', 'a "quoted", {odd} name'],
    });
    expect(await t.row(b)).toMatchObject({ cited: true, source_count: 2 });
    const text = await t.pool.query('SELECT text FROM ai_answer_texts WHERE run_id = $1', [a]);
    expect(text.rows).toEqual([{ text: LONG_TEXT }]);
    expect(await ledger(now)).toEqual([{ kind: 'track', credits: 10 }]);
  });

  it('10 answers at the same time share new URLs without a deadlock', async () => {
    const now = newDay();
    const runs = await Promise.all(
      Array.from({ length: 10 }, () => t.submittedRun(site.domainId, { kind: 'snapshot' })),
    );
    const paths = Array.from({ length: 9 }, (_, i) => `shared-${i}`);
    // Another transaction holds the middle URL until every answer waits. Without a fixed order,
    // answers from both ends would then hold URLs that the others need: a certain deadlock.
    const holder = await t.pool.connect();
    let results: PromiseSettledResult<unknown>[];
    try {
      await holder.query('BEGIN');
      await holder.query('INSERT INTO ai_source_urls (url, host) VALUES ($1, $2)', [
        url('shared-4'),
        t.sourceHost,
      ]);
      const pending = Promise.allSettled(
        runs.map((id, i) => {
          const order = i % 2 === 0 ? paths : [...paths].reverse();
          const sources = order.map((path, at) => source(at + 1, path));
          return answers.recordAnswer(id, TASK_ID, answer({ sources }), now);
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      await holder.query('ROLLBACK');
      results = await pending;
    } finally {
      holder.release();
    }
    expect(results.filter((r) => r.status === 'rejected')).toEqual([]);
    for (const id of runs) expect(await cited(id)).toHaveLength(9);
    const { rows } = await t.pool.query(
      'SELECT COUNT(*)::int AS n FROM ai_source_urls WHERE url LIKE $1',
      [`${url('shared-')}%`],
    );
    expect(rows[0].n).toBe(9);
    expect(await ledger(now)).toEqual([{ kind: 'snapshot', credits: 50 }]);
  });

  it('2 polls of the same answer at the same time charge and store it once', async () => {
    const now = newDay();
    const id = await t.submittedRun(site.domainId);
    const both = await Promise.all([
      answers.recordAnswer(id, TASK_ID, answer(), now),
      answers.recordAnswer(id, TASK_ID, answer(), now),
    ]);
    expect(both.filter((r) => r === null)).toHaveLength(1);
    expect((await t.row(id)).credits_charged).toBe(5);
    expect(await ledger(now)).toEqual([{ kind: 'track', credits: 5 }]);
    // A late failure of the same task changes nothing.
    await answers.recordFailure(id, 'late', { now, taskId: TASK_ID });
    expect(await t.row(id)).toMatchObject({ status: 'done', error: null });
  });

  it('an empty first answer goes back to the queue with its charge, the second one is final', async () => {
    const now = newDay();
    const id = await t.submittedRun(site.domainId, { attempts: 0 });
    const empty = answer({ text: 'No.', creditsCharged: 4 });
    expect(await answers.recordAnswer(id, TASK_ID, empty, now)).not.toBeNull();
    expect(await t.row(id)).toMatchObject({
      status: 'pending',
      attempts: 1,
      credits_charged: 4,
      credits_reserved: 0,
      vendor_task_id: null,
      submitted_at: null,
      completed_at: null,
      empty_answer: null,
    });
    expect(await ledger(now)).toEqual([{ kind: 'track', credits: 4 }]);

    await t.pool.query(
      `UPDATE ai_tracking_runs SET status = 'submitted', vendor_task_id = 'second' WHERE id = $1`,
      [id],
    );
    await answers.recordAnswer(id, 'second', empty, now);
    expect(await t.row(id)).toMatchObject({
      status: 'done',
      credits_charged: 8,
      empty_answer: true,
      source_count: 0,
    });
    expect(await ledger(now)).toEqual([{ kind: 'track', credits: 8 }]);
  });

  it('a late answer or failure of a replaced task changes and charges nothing', async () => {
    const now = newDay();
    const id = await t.submittedRun(site.domainId, { taskId: 'first' });
    const empty = answer({ text: 'No.', creditsCharged: 4 });
    await answers.recordAnswer(id, 'first', empty, now);
    await t.pool.query(
      `UPDATE ai_tracking_runs SET status = 'submitted', vendor_task_id = 'second', credits_reserved = 5
       WHERE id = $1`,
      [id],
    );
    const before = await t.row(id);

    const late = answer({ sources: [source(1, 'late')] });
    expect(await answers.recordAnswer(id, 'first', late, now)).toBeNull();
    await answers.recordFailure(id, 'late', { now, taskId: 'first' });
    expect(await t.row(id)).toEqual(before);
    expect(await cited(id)).toEqual([]);
    expect(await ledger(now)).toEqual([{ kind: 'track', credits: 4 }]);

    expect(await answers.recordAnswer(id, 'second', late, now)).not.toBeNull();
    expect(await t.row(id)).toMatchObject({ status: 'done', credits_charged: 9 });
    expect(await ledger(now)).toEqual([{ kind: 'track', credits: 9 }]);
  });

  it('a late submit failure does not touch a run that has a paid task', async () => {
    // Worker A lost its lease, worker B stored the task. A then reports its failed submit.
    const paid = await t.submittedRun(site.domainId);
    const before = await t.row(paid);
    await answers.recordFailure(paid, 'submit_failed');
    expect(await t.row(paid)).toEqual(before);

    const open = await t.run(site.domainId, { status: 'submitted', reserved: 5 });
    await answers.recordFailure(open, 'task_failed', { taskId: 'other' });
    expect(await t.row(open)).toMatchObject({ status: 'submitted', credits_reserved: 5 });
    await answers.recordFailure(open, 'submit_failed');
    expect(await t.row(open)).toMatchObject({ status: 'pending', attempts: 1 });
  });

  it('stores an answer that holds NUL characters', async () => {
    const id = await t.submittedRun(site.domainId);
    const dirty = answer({
      text: `Gen\u0000Ready. ${LONG_TEXT}`,
      entities: ['A\u0000B'],
      sources: [source(1, 'nul\u0000path', 'la\u0000bel')],
    });
    await answers.recordAnswer(id, TASK_ID, dirty, newDay());
    expect((await t.row(id)).entities).toEqual(['AB']);
    expect(await cited(id)).toEqual([
      { position: 1, url: url('nulpath'), host: t.sourceHost, first_label: 'label' },
    ]);
  });

  it('a domain deleted before the answer gives null, one log line and no row', async () => {
    const now = newDay();
    const gone = await t.site('gone');
    const id = await t.submittedRun(gone.domainId);
    await t.pool.query('DELETE FROM domains WHERE id = $1', [gone.domainId]);
    const log = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(
      await answers.recordAnswer(id, TASK_ID, answer({ sources: [source(1, 'gone')] }), now),
    ).toBeNull();
    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0][0])).toContain(id);
    log.mockRestore();
    expect(await ledger(now)).toEqual([]);
  });

  it('an error in the transaction stores nothing and leaves the run submitted', async () => {
    const now = newDay();
    const id = await t.submittedRun(site.domainId);
    const bad = answer({ creditsCharged: -1, sources: [source(1, 'rolled-back')] });
    await expect(answers.recordAnswer(id, TASK_ID, bad, now)).rejects.toThrow(RangeError);
    expect(await t.row(id)).toMatchObject({ status: 'submitted', credits_reserved: 5 });
    expect(await cited(id)).toEqual([]);
    expect(await ledger(now)).toEqual([]);
    // The connection went back to the pool without an open transaction.
    expect(await answers.recordAnswer(id, TASK_ID, answer(), now)).not.toBeNull();
  });

  it('the first failure retries the run, the second one is final', async () => {
    const now = newDay();
    const id = await t.submittedRun(site.domainId);
    await Promise.all([
      answers.recordFailure(id, 'task_failed', { now, taskId: TASK_ID }),
      answers.recordFailure(id, 'task_failed', { now, taskId: TASK_ID }),
    ]);
    const cleared = { credits_reserved: 0, lease_until: null, attempts: 1, error: 'task_failed' };
    expect(await t.row(id)).toMatchObject({
      ...cleared,
      status: 'pending',
      vendor_task_id: null,
      submitted_at: null,
      completed_at: null,
    });
    await t.pool.query(`UPDATE ai_tracking_runs SET status = 'submitted' WHERE id = $1`, [id]);
    await answers.recordFailure(id, 'task_failed', { now });
    expect(await t.row(id)).toMatchObject({ ...cleared, status: 'failed', completed_at: now });
  });

  it('a paid answer that cannot be read is charged once and is not sent again', async () => {
    const now = newDay();
    const id = await t.submittedRun(site.domainId, { attempts: 0 });
    const paid = { now, creditsCharged: 5 };
    await answers.recordFailure(id, 'unparseable_response', { ...paid, taskId: 'other' });
    expect(await t.row(id)).toMatchObject({ status: 'submitted', credits_charged: 0 });
    expect(await ledger(now)).toEqual([]);

    await Promise.all([
      answers.recordFailure(id, 'unparseable_response', { ...paid, taskId: TASK_ID }),
      answers.recordFailure(id, 'unparseable_response', { ...paid, taskId: TASK_ID }),
    ]);
    expect(await t.row(id)).toMatchObject({
      status: 'failed',
      error: 'unparseable_response',
      completed_at: now,
      credits_charged: 5,
      credits_reserved: 0,
      lease_until: null,
    });
    expect(await ledger(now)).toEqual([{ kind: 'track', credits: 5 }]);
  });
});
