import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClaimedRun, PollableRun } from '../services/aiTracking/queue';
import {
  VendorError,
  type AnswerVendor,
  type VendorTask,
} from '../services/aiTracking/vendors/types';

const h = vi.hoisted(() => ({
  activateWaitingProfiles: vi.fn(),
  processSnapshots: vi.fn(),
  buildDueGapLists: vi.fn(),
  checkBriefs: vi.fn(),
  runListenSteps: vi.fn(),
  planDueRuns: vi.fn(),
  claimRuns: vi.fn(),
  markSubmitted: vi.fn(),
  releaseRuns: vi.fn(),
  listPollable: vi.fn(),
  expireStale: vi.fn(),
  recordAnswer: vi.fn(),
  recordFailure: vi.fn(),
  recomputeWeek: vi.fn(),
  listWeeksWithAnswers: vi.fn(),
  maybeSendSpendAlert: vi.fn(),
  sendOpsAlert: vi.fn(),
}));
vi.mock('../db', () => ({ pool: {}, db: {} }));
vi.mock('../services/usageService', () => ({ resolveEffectivePlan: () => 'pro' }));
vi.mock('../services/opsAlert', () => ({ sendOpsAlert: h.sendOpsAlert }));
vi.mock('../services/aiTracking/queue', async (original) => ({
  ...(await original<typeof import('../services/aiTracking/queue')>()),
  planDueRuns: h.planDueRuns,
  claimRuns: h.claimRuns,
  markSubmitted: h.markSubmitted,
  releaseRuns: h.releaseRuns,
  listPollable: h.listPollable,
  expireStale: h.expireStale,
}));
vi.mock('../services/aiTracking/profile', () => ({
  activateWaitingProfiles: h.activateWaitingProfiles,
}));
vi.mock('../services/aiTracking/snapshotProcess', () => ({ processSnapshots: h.processSnapshots }));
vi.mock('../services/aiGaps/build', () => ({ buildDueGapLists: h.buildDueGapLists }));
vi.mock('../services/aiGaps/prove', () => ({ checkBriefs: h.checkBriefs }));
vi.mock('../services/listen/step', () => ({ runListenSteps: h.runListenSteps }));
vi.mock('../services/aiTracking/answers', () => ({
  recordAnswer: h.recordAnswer,
  recordFailure: h.recordFailure,
}));
vi.mock('../services/aiTracking/totals', () => ({
  recomputeWeek: h.recomputeWeek,
  listWeeksWithAnswers: h.listWeeksWithAnswers,
}));
vi.mock('../services/aiTracking/spend', async (original) => ({
  ...(await original<typeof import('../services/aiTracking/spend')>()),
  maybeSendSpendAlert: h.maybeSendSpendAlert,
}));

import {
  CLAIM_LIMIT,
  MAX_RECOMPUTES,
  POLL_CONCURRENCY,
  resetAiTrackingJobState,
  tickAiTracking,
} from './aiTracking';

const NOW = new Date('2026-12-16T10:00:00Z'); // a Wednesday
const LATER = new Date('2026-12-16T23:58:00Z');
const NEXT_DAY = new Date('2026-12-17T00:00:00Z');
const MONDAY = '2026-12-14';

const claimed = (n: number, over: Partial<ClaimedRun> = {}): ClaimedRun => ({
  runId: `r${n}`,
  domainId: 'd1',
  engine: 'chatgpt',
  kind: 'track',
  attempts: 0,
  idempotencyKey: `r${n}:0`,
  promptText: `prompt ${n}`,
  searchQuery: `query ${n}`,
  country: 'BG',
  language: 'bg',
  ...over,
});
/** Every run made by pollable(), so that recordAnswer can return its context. */
const madeRuns = new Map<string, PollableRun>();
const pollable = (n: number, over: Partial<PollableRun> = {}): PollableRun => {
  const run: PollableRun = {
    runId: `r${n}`,
    taskId: `t${n}`,
    domainId: 'd1',
    runDate: '2026-12-16',
    kind: 'track',
    ...over,
  };
  madeRuns.set(run.runId, run);
  return run;
};
const answer = { text: 'x', sources: [], entities: [], aioPresent: null, creditsCharged: 5 };

const submit = vi.fn<AnswerVendor['submit']>();
const poll = vi.fn<AnswerVendor['poll']>();
const vendor: AnswerVendor = {
  id: 'cloro',
  engines: ['chatgpt'],
  submit,
  poll,
  countries: vi.fn(),
};
const tick = (now = NOW) => tickAiTracking(now, { vendor });
const claims = (...runs: ClaimedRun[]) => h.claimRuns.mockResolvedValue({ runs, level: 'ok' });
let errors: ReturnType<typeof vi.spyOn>;
let warnings: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  resetAiTrackingJobState();
  process.env.CLORO_API_KEY = 'test-key';
  process.env.AI_TRACKING_ENABLED = '1';
  for (const mock of [...Object.values(h), submit, poll]) mock.mockReset();
  claims();
  h.listPollable.mockResolvedValue([]);
  h.listWeeksWithAnswers.mockResolvedValue([]);
  h.recordAnswer.mockImplementation(async (runId: string) => {
    const run = madeRuns.get(runId);
    return run ? { domainId: run.domainId, runDate: run.runDate, kind: run.kind } : null;
  });
  submit.mockImplementation(async (tasks: VendorTask[]) =>
    tasks.map((t) => ({ key: t.key, ok: true, taskId: `task-${t.key}`, creditsToCharge: 5 })),
  );
  poll.mockResolvedValue({ state: 'completed', answer });
  errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  warnings = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  errors.mockRestore();
  warnings.mockRestore();
  delete process.env.CLORO_API_KEY;
  delete process.env.AI_TRACKING_ENABLED;
});
const logged = () => errors.mock.calls.map((c: unknown[]) => c.join(' '));
const warned = () => warnings.mock.calls.map((c: unknown[]) => c.join(' '));

describe('submit', () => {
  it('submits claimed runs in one batch and marks each submitted', async () => {
    claims(claimed(1), claimed(2, { kind: 'snapshot', engine: 'aioverview', language: null }));
    submit.mockImplementation(async (tasks) =>
      [...tasks]
        .reverse()
        .map((t) => ({ key: t.key, ok: true, taskId: `task-${t.key}`, creditsToCharge: 5 })),
    );
    await tick();
    expect(h.claimRuns).toHaveBeenCalledTimes(1);
    expect(h.claimRuns.mock.calls[0].slice(0, 2)).toEqual([NOW, CLAIM_LIMIT]);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0][0]).toEqual([
      {
        key: 'r1:0',
        engine: 'chatgpt',
        prompt: 'prompt 1',
        searchQuery: 'query 1',
        country: 'BG',
        language: 'bg',
        priority: 1,
      },
      {
        key: 'r2:0',
        engine: 'aioverview',
        prompt: 'prompt 2',
        searchQuery: 'query 2',
        country: 'BG',
        language: null,
        priority: 5,
      },
    ]);
    expect(h.markSubmitted.mock.calls.toSorted()).toEqual([
      ['r1', 'task-r1:0', 'r1:0'],
      ['r2', 'task-r2:0', 'r2:0'],
    ]);
    expect(h.releaseRuns).not.toHaveBeenCalled();
  });

  it('makes no request when nothing was claimed', async () => {
    await tick();
    expect(submit).not.toHaveBeenCalled();
  });

  it('a task without a result keeps its key, a refused task counts as a failure', async () => {
    claims(claimed(1), claimed(2), claimed(3));
    submit.mockResolvedValue([
      { key: 'r1:0', ok: false, error: 'missing_result' },
      { key: 'r2:0', ok: false, error: 'INVALID_COUNTRY' },
      { key: 'r3:0', ok: true, taskId: 't3', creditsToCharge: 5 },
    ]);
    await tick();
    expect(h.releaseRuns.mock.calls).toEqual([[['r1']]]);
    expect(h.recordFailure.mock.calls).toEqual([['r2', 'INVALID_COUNTRY', { now: NOW }]]);
    expect(h.markSubmitted.mock.calls).toEqual([['r3', 't3', 'r3:0']]);
  });

  it('a credit error on one task releases it, stores the others, pauses and alerts once', async () => {
    claims(...[1, 2, 3, 4, 5, 6].map((n) => claimed(n)));
    submit.mockResolvedValue([
      { key: 'r1:0', ok: true, taskId: 't1', creditsToCharge: 5 },
      { key: 'r2:0', ok: false, error: 'out_of_credits' },
      { key: 'r3:0', ok: false, error: 'VALIDATION_ERROR' },
      { key: 'r4:0', ok: false, error: 'try_later' },
      { key: 'r5:0', ok: false, error: 'out_of_credits' },
      { key: 'r6:0', ok: true, taskId: 't6', creditsToCharge: 5 },
    ]);
    h.releaseRuns.mockRejectedValueOnce(new Error('db'));
    await tick();
    expect(h.markSubmitted.mock.calls).toEqual([
      ['r1', 't1', 'r1:0'],
      ['r6', 't6', 'r6:0'],
    ]);
    expect(h.recordFailure.mock.calls).toEqual([['r3', 'VALIDATION_ERROR', { now: NOW }]]);
    expect(h.releaseRuns.mock.calls.flatMap(([ids]) => ids).toSorted()).toEqual(['r2', 'r4', 'r5']);
    expect(h.sendOpsAlert).toHaveBeenCalledTimes(1);
    expect(h.sendOpsAlert.mock.calls[0][1]).toContain('Add credits at cloro');
    expect(h.maybeSendSpendAlert).not.toHaveBeenCalled();

    await tick(LATER);
    expect(h.claimRuns).toHaveBeenCalledTimes(1);
    await tick(NEXT_DAY);
    expect(h.claimRuns).toHaveBeenCalledTimes(2);
    expect(h.sendOpsAlert).toHaveBeenCalledTimes(2);
  });

  it('a limit of the vendor on one task releases it without a pause or an alert', async () => {
    claims(claimed(1), claimed(2));
    submit.mockResolvedValue([
      { key: 'r1:0', ok: false, error: 'try_later' },
      { key: 'r2:0', ok: true, taskId: 't2', creditsToCharge: 5 },
    ]);
    await tick();
    expect(h.releaseRuns.mock.calls).toEqual([[['r1']]]);
    expect(h.recordFailure).not.toHaveBeenCalled();
    expect(h.sendOpsAlert).not.toHaveBeenCalled();
    await tick();
    expect(h.claimRuns).toHaveBeenCalledTimes(2);
  });

  it('one result that cannot be stored does not stop the others', async () => {
    claims(claimed(1), claimed(2));
    h.markSubmitted.mockRejectedValueOnce(new Error('secret detail'));
    await tick();
    expect(h.markSubmitted).toHaveBeenCalledTimes(2);
    expect(logged()).toEqual([expect.stringMatching(/^\[ai-tracking\].*r1/)]);
    expect(logged()[0]).not.toContain('secret');
  });

  it.each(['rate_limited', 'unavailable'] as const)(
    'a 429 on submit releases the batch (%s)',
    async (kind) => {
      claims(claimed(1), claimed(2));
      submit.mockRejectedValueOnce(new VendorError(kind, 'no'));
      await tick();
      expect(h.releaseRuns.mock.calls).toEqual([[['r1', 'r2']]]);
      expect(h.recordFailure).not.toHaveBeenCalled();
      expect(h.maybeSendSpendAlert).not.toHaveBeenCalled();
      await tick();
      expect(submit).toHaveBeenCalledTimes(2);
    },
  );

  it('out of credits pauses submits until the next UTC day and sends its own alert', async () => {
    claims(claimed(1));
    submit.mockRejectedValueOnce(new VendorError('out_of_credits', 'no'));
    h.releaseRuns.mockRejectedValueOnce(new Error('db'));
    await tick();
    expect(h.releaseRuns.mock.calls).toEqual([[['r1']]]);
    expect(h.sendOpsAlert).toHaveBeenCalledTimes(1);
    expect(h.sendOpsAlert.mock.calls[0][1]).toContain('Add credits at cloro');
    expect(h.maybeSendSpendAlert).not.toHaveBeenCalled();

    h.listPollable.mockResolvedValue([pollable(9)]);
    await tick(LATER);
    expect(h.claimRuns).toHaveBeenCalledTimes(1);
    expect(h.recordAnswer).toHaveBeenCalledTimes(1);
    expect(h.recomputeWeek).toHaveBeenCalledTimes(1);
    expect(h.expireStale).toHaveBeenCalledTimes(2);

    await tick(NEXT_DAY);
    expect(h.claimRuns).toHaveBeenCalledTimes(2);
    expect(submit).toHaveBeenCalledTimes(2);
  });

  it('a wrong key leaves the rows to their lease, pauses the day and sends one alert per day', async () => {
    claims(claimed(1));
    submit.mockRejectedValue(new VendorError('auth', 'no'));
    await tick();
    await tick(LATER);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(h.claimRuns).toHaveBeenCalledTimes(1);
    expect(h.sendOpsAlert).toHaveBeenCalledTimes(1);
    expect(h.sendOpsAlert.mock.calls[0][1]).toContain('CLORO_API_KEY');
    expect(h.sendOpsAlert.mock.calls[0][1]).not.toContain('test-key');
    await tick(NEXT_DAY);
    expect(h.sendOpsAlert).toHaveBeenCalledTimes(2);
    expect(h.releaseRuns).not.toHaveBeenCalled();
    expect(h.recordFailure).not.toHaveBeenCalled();
  });

  it.each([
    // The message of a VendorError holds the status code, never the key or a body.
    ['cloro returned HTTP 418', new VendorError('other', 'cloro returned HTTP 418')],
    ['Error', new Error('secret body')],
  ])('an unknown submit error (%s) leaves the rows to their lease', async (label, err) => {
    claims(claimed(1), claimed(2));
    submit.mockRejectedValueOnce(err);
    await tick();
    expect(h.releaseRuns).not.toHaveBeenCalled();
    expect(h.recordFailure).not.toHaveBeenCalled();
    expect(logged()).toEqual([expect.stringContaining(label)]);
    expect(logged()[0]).not.toContain('secret');
    await tick();
    expect(submit).toHaveBeenCalledTimes(2);
  });
});

describe('poll', () => {
  it('a completed poll records the answer and recomputes its week once', async () => {
    h.listPollable.mockResolvedValue([
      pollable(1),
      pollable(2, { runDate: MONDAY }),
      pollable(3, { runDate: '2026-12-13' }),
      pollable(4, { domainId: 'd2', kind: 'snapshot' }),
    ]);
    await tick();
    expect(h.recordAnswer.mock.calls[0]).toEqual(['r1', 't1', answer, NOW]);
    expect(h.recordAnswer).toHaveBeenCalledTimes(4);
    expect(h.recomputeWeek.mock.calls.toSorted()).toEqual([
      ['d1', '2026-12-07'],
      ['d1', MONDAY],
    ]);
  });

  it('a failed poll result calls recordFailure', async () => {
    h.listPollable.mockResolvedValue([pollable(1), pollable(2)]);
    poll.mockResolvedValueOnce({ state: 'failed', error: 'TIMEOUT', creditsCharged: 0 });
    poll.mockResolvedValueOnce({
      state: 'failed',
      error: 'unparseable_response',
      creditsCharged: 5,
    });
    await tick();
    expect(h.recordFailure.mock.calls).toEqual([
      ['r1', 'TIMEOUT', { now: NOW, taskId: 't1', creditsCharged: 0 }],
      ['r2', 'unparseable_response', { now: NOW, taskId: 't2', creditsCharged: 5 }],
    ]);
    expect(h.recomputeWeek).not.toHaveBeenCalled();
  });

  it('a pending task and an answer of a replaced task change nothing', async () => {
    h.listPollable.mockResolvedValue([pollable(1), pollable(2)]);
    poll.mockResolvedValueOnce({ state: 'pending' });
    h.recordAnswer.mockResolvedValue(null);
    await tick();
    expect(h.recordAnswer).toHaveBeenCalledTimes(1);
    expect(h.recordFailure).not.toHaveBeenCalled();
    expect(h.recomputeWeek).not.toHaveBeenCalled();
  });

  it('polls at most POLL_CONCURRENCY tasks at the same time', async () => {
    h.listPollable.mockResolvedValue(Array.from({ length: 35 }, (_, i) => pollable(i)));
    let open = 0;
    let most = 0;
    poll.mockImplementation(async () => {
      most = Math.max(most, ++open);
      await new Promise((resolve) => setImmediate(resolve));
      open -= 1;
      return { state: 'pending' };
    });
    await tick();
    expect(poll).toHaveBeenCalledTimes(35);
    expect(most).toBe(POLL_CONCURRENCY);
  });

  it('an error on one poll is logged with its run and does not stop the others', async () => {
    h.listPollable.mockResolvedValue(Array.from({ length: 30 }, (_, i) => pollable(i)));
    poll.mockRejectedValueOnce(new VendorError('unavailable', 'no'));
    h.recordAnswer.mockRejectedValueOnce(new Error('db'));
    await tick();
    expect(poll).toHaveBeenCalledTimes(30);
    expect(h.recordAnswer).toHaveBeenCalledTimes(29);
    expect(logged()).toHaveLength(2);
    expect(logged().some((l: string) => /r0\b.*unavailable/.test(l))).toBe(true);
  });

  it.each(['rate_limited', 'out_of_credits', 'auth'] as const)(
    '%s on one poll stops further polls in this tick',
    async (kind) => {
      h.listPollable.mockResolvedValue(Array.from({ length: 50 }, (_, i) => pollable(i)));
      poll.mockRejectedValue(new VendorError(kind, 'no'));
      await tick();
      expect(poll).toHaveBeenCalledTimes(POLL_CONCURRENCY);
      expect(logged()).toHaveLength(1);
      expect(h.recordFailure).not.toHaveBeenCalled();
      expect(h.expireStale).toHaveBeenCalledTimes(1);
      await tick();
      expect(poll).toHaveBeenCalledTimes(2 * POLL_CONCURRENCY);
    },
  );
});

describe('the log line of failed runs', () => {
  const failPolls = (...codes: string[]) => {
    h.listPollable.mockResolvedValue(codes.map((_, i) => pollable(i)));
    for (const error of codes) {
      poll.mockResolvedValueOnce({ state: 'failed', error, creditsCharged: 0 });
    }
  };

  it('is one for each phase, with the count of each label', async () => {
    claims(claimed(1), claimed(2), claimed(3));
    submit.mockResolvedValue([
      { key: 'r1:0', ok: false, error: 'INVALID_COUNTRY' },
      { key: 'r2:0', ok: false, error: 'INVALID_COUNTRY' },
      { key: 'r3:0', ok: true, taskId: 't3', creditsToCharge: 5 },
    ]);
    failPolls('task_not_found', ...Array<string>(10).fill('unparseable_response'), 'TIMEOUT');
    await tick();
    expect(warned()).toEqual([
      '[ai-tracking] submit: 2 runs failed: INVALID_COUNTRY 2',
      '[ai-tracking] poll: 12 runs failed: unparseable_response 10, task_not_found 1, TIMEOUT 1',
    ]);
  });

  it('cuts and cleans a code of the vendor', async () => {
    failPolls('bad code:\n<b>"x"</b>', 'é?', 'A'.repeat(200));
    await tick();
    expect(warned()).toEqual([
      `[ai-tracking] poll: 3 runs failed: badcodebxb 1, unknown_error 1, ${'A'.repeat(60)} 1`,
    ]);
  });

  it('counts only the failures that were stored, also when the polls stop', async () => {
    failPolls('TIMEOUT', 'TIMEOUT');
    h.listPollable.mockResolvedValue(Array.from({ length: 50 }, (_, i) => pollable(i)));
    poll.mockRejectedValue(new VendorError('rate_limited', 'no'));
    h.recordFailure.mockRejectedValueOnce(new Error('db'));
    await tick();
    expect(warned()).toEqual(['[ai-tracking] poll: 1 run failed: TIMEOUT 1']);
  });

  it('is absent when no run fails', async () => {
    claims(claimed(1));
    h.listPollable.mockResolvedValue([pollable(1)]);
    await tick();
    expect(warned()).toEqual([]);
  });
});

describe('poll while the vendor is down', () => {
  const runs = Array.from({ length: 50 }, (_, i) => pollable(i));
  const down = new VendorError('unavailable', 'cloro unavailable (503)');

  it('5 unavailable polls stop further polls in this tick', async () => {
    h.listPollable.mockResolvedValue(runs);
    poll.mockRejectedValue(down);
    await tick();
    expect(poll).toHaveBeenCalledTimes(POLL_CONCURRENCY);
    expect(logged()).toHaveLength(5);
    expect(logged()[0]).toContain('503');
    // The next tick counts from 0 again.
    await tick();
    expect(poll).toHaveBeenCalledTimes(2 * POLL_CONCURRENCY);
    expect(logged()).toHaveLength(10);
  });

  it('4 unavailable polls do not', async () => {
    h.listPollable.mockResolvedValue(runs);
    for (let i = 0; i < 4; i++) poll.mockRejectedValueOnce(down);
    await tick();
    expect(poll).toHaveBeenCalledTimes(50);
    expect(h.recordAnswer).toHaveBeenCalledTimes(46);
  });
});

describe('totals', () => {
  const repairWeeks = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ domainId: `old${i}`, weekStart: MONDAY }));

  it('makes at most MAX_RECOMPUTES per tick, the weeks with a new answer first', async () => {
    h.listWeeksWithAnswers.mockResolvedValue(repairWeeks(MAX_RECOMPUTES + 5));
    h.planDueRuns.mockResolvedValue(0);
    await tick();
    expect(h.recomputeWeek).toHaveBeenCalledTimes(MAX_RECOMPUTES);

    h.recomputeWeek.mockClear();
    h.listPollable.mockResolvedValueOnce([pollable(1), pollable(2, { domainId: 'old52' })]);
    await tick();
    const domains = h.recomputeWeek.mock.calls.map(([domainId]) => domainId);
    expect(domains).toEqual(['d1', 'old52', 'old50', 'old51', 'old53', 'old54']);
    await tick();
    expect(h.recomputeWeek).toHaveBeenCalledTimes(6);
  });

  it('weeks that always fail do not block the others', async () => {
    const weeks = repairWeeks(MAX_RECOMPUTES + 1);
    h.listWeeksWithAnswers.mockResolvedValue(weeks);
    h.recomputeWeek.mockRejectedValue(new Error('db'));
    await tick();
    h.recomputeWeek.mockClear();
    await tick();
    expect(h.recomputeWeek.mock.calls[0]).toEqual([`old${MAX_RECOMPUTES}`, MONDAY]);
  });

  it('one failing recompute does not stop the others and is tried again on the next tick', async () => {
    h.listPollable.mockResolvedValueOnce([pollable(1), pollable(2, { domainId: 'd2' })]);
    h.recomputeWeek.mockRejectedValueOnce(new Error('db'));
    await tick();
    expect(h.recomputeWeek.mock.calls).toEqual([
      ['d1', MONDAY],
      ['d2', MONDAY],
    ]);
    await tick();
    expect(h.recomputeWeek.mock.calls.slice(2)).toEqual([['d1', MONDAY]]);
    await tick();
    expect(h.recomputeWeek).toHaveBeenCalledTimes(3);
  });

  it('the first tick repairs the current and the previous week, once per process', async () => {
    h.listWeeksWithAnswers.mockRejectedValueOnce(new Error('db'));
    h.listWeeksWithAnswers.mockResolvedValue([
      { domainId: 'd1', weekStart: MONDAY },
      { domainId: 'd7', weekStart: '2026-12-07' },
    ]);
    h.listPollable.mockResolvedValueOnce([pollable(1)]);
    await tick();
    // The list failed: the answer of this tick is counted, the repair waits for the next tick.
    expect(h.recomputeWeek.mock.calls).toEqual([['d1', MONDAY]]);
    await tick();
    await tick();
    expect(h.listWeeksWithAnswers.mock.calls).toEqual([
      [['2026-12-07', MONDAY]],
      [['2026-12-07', MONDAY]],
    ]);
    expect(h.recomputeWeek.mock.calls.slice(1)).toEqual([
      ['d1', MONDAY],
      ['d7', '2026-12-07'],
    ]);
  });
});

describe('tick', () => {
  it('runs the steps in order', async () => {
    claims(claimed(1));
    h.listPollable.mockResolvedValue([pollable(1)]);
    await tick();
    const order = [
      h.activateWaitingProfiles,
      h.planDueRuns,
      h.claimRuns,
      submit,
      h.markSubmitted,
      h.listPollable,
      poll,
      h.recordAnswer,
      h.expireStale,
      h.recomputeWeek,
      h.processSnapshots,
    ].map((m) => m.mock.invocationCallOrder[0]);
    expect(order).toEqual(order.toSorted((a, b) => a - b));
  });

  const STEPS = [
    'activateWaitingProfiles',
    'planDueRuns',
    'claimRuns',
    'listPollable',
    'expireStale',
    'processSnapshots',
  ] as const;
  it.each(STEPS)('an error in %s is logged and the next steps still run', async (name) => {
    h[name].mockRejectedValueOnce(new Error('secret detail'));
    await tick();
    for (const step of STEPS) {
      expect(h[step]).toHaveBeenCalledTimes(1);
    }
    expect(h.listWeeksWithAnswers).toHaveBeenCalledTimes(1);
    expect(logged()).toHaveLength(1);
    expect(logged()[0]).not.toContain('secret');
  });

  it('the gap step runs after the snapshot step and an error in it is logged', async () => {
    await tick();
    expect(h.buildDueGapLists).toHaveBeenCalledTimes(1);
    expect(h.buildDueGapLists).toHaveBeenCalledWith(NOW);
    expect(h.buildDueGapLists.mock.invocationCallOrder[0]).toBeGreaterThan(
      h.processSnapshots.mock.invocationCallOrder[0],
    );

    h.buildDueGapLists.mockRejectedValueOnce(
      Object.assign(new Error('secret detail'), { code: '57014' }),
    );
    await tick();
    expect(logged()).toEqual(['[ai-tracking] the gap lists failed: 57014']);
    // The paid steps of that tick ran before it.
    expect(h.expireStale).toHaveBeenCalledTimes(2);
    expect(h.processSnapshots).toHaveBeenCalledTimes(2);
  });

  it('the listen steps run after the snapshot step and before the gap lists, and an error is logged', async () => {
    await tick();
    expect(h.runListenSteps).toHaveBeenCalledTimes(1);
    expect(h.runListenSteps).toHaveBeenCalledWith(NOW);
    expect(h.runListenSteps.mock.invocationCallOrder[0]).toBeGreaterThan(
      h.expireStale.mock.invocationCallOrder[0],
    );
    expect(h.runListenSteps.mock.invocationCallOrder[0]).toBeGreaterThan(
      h.processSnapshots.mock.invocationCallOrder[0],
    );
    expect(h.runListenSteps.mock.invocationCallOrder[0]).toBeLessThan(
      h.buildDueGapLists.mock.invocationCallOrder[0],
    );

    h.runListenSteps.mockRejectedValueOnce(
      Object.assign(new Error('secret detail'), { code: '57014' }),
    );
    await tick();
    expect(logged()).toEqual(['[ai-tracking] the listen steps failed: 57014']);
    expect(h.buildDueGapLists).toHaveBeenCalledTimes(2);
  });

  it('the brief check step runs last and an error in it is logged', async () => {
    await tick();
    expect(h.checkBriefs).toHaveBeenCalledTimes(1);
    expect(h.checkBriefs).toHaveBeenCalledWith(NOW);
    expect(h.checkBriefs.mock.invocationCallOrder[0]).toBeGreaterThan(
      h.buildDueGapLists.mock.invocationCallOrder[0],
    );

    h.checkBriefs.mockRejectedValueOnce(
      Object.assign(new Error('secret detail'), { code: '57014' }),
    );
    await tick();
    expect(logged()).toEqual(['[ai-tracking] the brief checks failed: 57014']);
  });

  it('an error in the gap step does not stop the brief checks', async () => {
    h.buildDueGapLists.mockRejectedValueOnce(new Error('x'));
    await tick();
    expect(h.checkBriefs).toHaveBeenCalledTimes(1);
  });

  it('an error in an earlier step does not stop the gap step', async () => {
    h.processSnapshots.mockRejectedValueOnce(new Error('x'));
    await tick();
    expect(h.buildDueGapLists).toHaveBeenCalledTimes(1);
  });

  it('a tick does not start while the previous one runs', async () => {
    let finish = () => {};
    h.planDueRuns.mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)));
    const first = tick();
    await tick();
    await vi.waitFor(() => expect(h.planDueRuns).toHaveBeenCalledTimes(1));
    expect(h.claimRuns).not.toHaveBeenCalled();
    finish();
    await first;
    await tick();
    expect(h.planDueRuns).toHaveBeenCalledTimes(2);
    expect(h.claimRuns).toHaveBeenCalledTimes(2);
  });

  it('a tick that runs for more than 15 minutes gives one log line and one alert', async () => {
    const after = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
    for (let round = 1; round <= 2; round++) {
      let finish = () => {};
      h.planDueRuns.mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)));
      const stuck = tick();
      await tick(after(14));
      expect(logged()).toHaveLength(round - 1);
      expect(h.sendOpsAlert).toHaveBeenCalledTimes(round - 1);
      await tick(after(16));
      await tick(after(18));
      expect(logged()).toHaveLength(round);
      expect(logged()[round - 1]).toMatch(/^\[ai-tracking\].*16 minutes/);
      expect(h.sendOpsAlert).toHaveBeenCalledTimes(round);
      const [subject, text] = h.sendOpsAlert.mock.calls[round - 1];
      expect(subject).toBe('AI tracking: a tick does not end');
      expect(text).toContain('16 minutes');
      expect(text).toContain('restart the server');
      finish();
      await stuck;
    }
  });
});
