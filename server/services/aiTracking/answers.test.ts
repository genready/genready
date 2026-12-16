import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VendorAnswer } from './vendors/types';

/** The decisions of answers.ts on a mocked pool. The SQL is proven in server/tests/aiTrackingAnswers.db.test.ts. */
const h = vi.hoisted(() => {
  const clientQuery = vi.fn();
  const release = vi.fn();
  return {
    poolQuery: vi.fn(),
    clientQuery,
    release,
    connect: vi.fn(async () => ({ query: clientQuery, release })),
  };
});
vi.mock('../../db', () => ({ pool: { query: h.poolQuery, connect: h.connect }, db: {} }));
vi.mock('../usageService', () => ({ resolveEffectivePlan: () => 'pro' }));
vi.mock('../opsAlert', () => ({ sendOpsAlert: vi.fn() }));

import { recordAnswer, recordFailure } from './answers';

type Call = [string, unknown[]?];
const NOW = new Date('2026-12-14T10:00:00Z');
const LONG_TEXT = `GenReady is a tool. ${'More words about it. '.repeat(20)}`;
const answer = (over: Partial<VendorAnswer> = {}): VendorAnswer => ({
  text: LONG_TEXT,
  sources: [{ position: 1, url: 'https://www.genready.ai/a', label: 'A' }],
  entities: ['GenReady'],
  aioPresent: null,
  creditsCharged: 5,
  ...over,
});
const runRow = {
  domain_id: 'd1',
  run_date: '2026-12-14',
  kind: 'track',
  status: 'submitted',
  vendor_task_id: 'task-1',
  attempts: 0,
  hostname: 'genready.ai',
  brand_names: ['GenReady'],
};
const withRun = (row: Partial<typeof runRow> | null) =>
  h.clientQuery.mockImplementation(async (text: string) => {
    if (text.includes('FOR UPDATE OF r')) return { rows: row ? [{ ...runRow, ...row }] : [] };
    return { rows: [], rowCount: 1 };
  });
const calls = (part: string) =>
  (h.clientQuery.mock.calls as unknown as Call[]).filter(([text]) => text.includes(part));
const LEDGER = 'INSERT INTO ai_spend_daily';

beforeEach(() => {
  for (const mock of [h.poolQuery, h.clientQuery, h.release]) mock.mockReset();
  h.connect.mockClear();
});

describe('recordAnswer', () => {
  it('recordAnswer on an empty first answer retries once and keeps the charged credits', async () => {
    withRun({});
    const empty = answer({ text: 'Sorry.', sources: [], creditsCharged: 4 });
    expect(await recordAnswer('r1', 'task-1', empty, NOW)).toEqual({
      domainId: 'd1',
      runDate: '2026-12-14',
      kind: 'track',
    });
    expect(calls("status = 'pending'")[0][1]).toEqual(['r1', 4]);
    expect(calls(LEDGER)[0][1]).toEqual(['2026-12-14', 'track', 4]);
    expect(calls('ai_answer_texts')).toHaveLength(0);

    // The second empty answer is final.
    h.clientQuery.mockClear();
    withRun({ attempts: 1 });
    await recordAnswer('r1', 'task-1', empty, NOW);
    expect(calls("status = 'pending'")).toHaveLength(0);
    expect(calls("status = 'done'")).toHaveLength(1);
    expect(calls('ai_answer_texts')).toHaveLength(1);
    expect(calls(LEDGER)).toHaveLength(1);
  });

  it('recordAnswer on a deleted run returns null without throwing', async () => {
    withRun(null);
    const log = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await recordAnswer('r1', 'task-1', answer(), NOW)).toBeNull();
    expect(calls(LEDGER)).toHaveLength(0);
    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0][0])).toMatch(/^\[ai-tracking\].*r1.*5 credits/);
    expect(h.release).toHaveBeenCalledTimes(1);
    log.mockRestore();
  });

  it.each(['pending', 'done', 'failed', 'skipped'])(
    'changes nothing on a run in status %s',
    async (status) => {
      withRun({ status });
      expect(await recordAnswer('r1', 'task-1', answer(), NOW)).toBeNull();
      expect(h.clientQuery.mock.calls.map(([text]) => String(text).trim().split(/\s/)[0])).toEqual([
        'BEGIN',
        'SELECT',
        'COMMIT',
      ]);
    },
  );

  it('acts only on the task that was polled', async () => {
    withRun({ vendor_task_id: 'task-2' });
    expect(await recordAnswer('r1', 'task-1', answer(), NOW)).toBeNull();
    expect(calls(LEDGER)).toHaveLength(0);
    expect(calls('UPDATE ai_tracking_runs')).toHaveLength(0);
    expect(await recordAnswer('r1', 'task-2', answer(), NOW)).not.toBeNull();
    expect(calls(LEDGER)).toHaveLength(1);
  });

  it('an absent AI Overview is a final result that is neither mentioned nor cited', async () => {
    withRun({});
    const none = answer({ text: 'GenReady', aioPresent: false });
    await recordAnswer('r1', 'task-1', none, NOW);
    const [, params] = calls("status = 'done'")[0];
    // mentioned, cited, aio_present, empty_answer
    expect(params?.slice(3, 7)).toEqual([false, false, false, false]);
  });

  it('normalizes the URLs and drops what cannot be stored', async () => {
    withRun({});
    const sources = [
      { position: 1, url: 'HTTPS://WWW.Example.com/Path?Q=1#part', label: null },
      { position: 2, url: 'https://www.example.com/Path?Q=1', label: 'Second\u0000 label' },
      { position: 3, url: '/relative', label: null },
      { position: 4, url: `https://long.example/${'a'.repeat(2048)}`, label: null },
      { position: 5, url: `https://${'a.'.repeat(130)}example/`, label: null },
      // 1,000 characters that grow past the limit when the URL is encoded.
      { position: 6, url: `https://grow.example/${'ж'.repeat(1000)}`, label: null },
    ];
    await recordAnswer('r1', 'task-1', answer({ sources }), NOW);
    expect(calls('INSERT INTO ai_source_urls')[0][1]).toEqual([
      ['https://www.example.com/Path?Q=1'],
      ['example.com'],
      ['Second label'],
    ]);
    expect(calls('INSERT INTO ai_answer_sources')[0][1]).toEqual([
      'r1',
      [1, 2],
      ['https://www.example.com/Path?Q=1', 'https://www.example.com/Path?Q=1'],
    ]);
  });

  it('rolls back, releases the client and throws when a statement fails', async () => {
    h.clientQuery.mockImplementation(async (text: string) => {
      if (text.includes('FOR UPDATE OF r')) return { rows: [runRow] };
      if (text.includes(LEDGER)) throw new Error('boom');
      return { rows: [], rowCount: 1 };
    });
    await expect(recordAnswer('r1', 'task-1', answer(), NOW)).rejects.toThrow('boom');
    expect(h.clientQuery.mock.calls.at(-1)?.[0]).toBe('ROLLBACK');
    expect(h.release).toHaveBeenCalledTimes(1);
  });
});

describe('recordFailure', () => {
  it('cuts the label to 120 characters and removes the NUL character', async () => {
    h.poolQuery.mockResolvedValue({ rows: [] });
    await recordFailure('r1', `a\u0000${'b'.repeat(200)}`, { now: NOW });
    expect(h.poolQuery.mock.calls[0][1]).toEqual(['r1', `a${'b'.repeat(119)}`, NOW, null]);
  });

  it('a failure without credits makes no ledger row', async () => {
    h.poolQuery.mockResolvedValue({ rows: [] });
    await recordFailure('r1', 'task_failed', { now: NOW, taskId: 'task-1', creditsCharged: 0 });
    expect(h.poolQuery).toHaveBeenCalledTimes(1);
    expect(h.connect).not.toHaveBeenCalled();
  });

  it('a paid failure charges the ledger in the same transaction, and only when the run matched', async () => {
    const paid = { now: NOW, taskId: 'task-1', creditsCharged: 5 };
    h.clientQuery.mockImplementation(async (text: string) =>
      text.includes('UPDATE ai_tracking_runs') ? { rows: [{ kind: 'snapshot' }] } : { rows: [] },
    );
    await recordFailure('r1', 'unparseable_response', paid);
    expect(calls(LEDGER)[0][1]).toEqual(['2026-12-14', 'snapshot', 5]);
    expect(h.clientQuery.mock.calls.at(-1)?.[0]).toBe('COMMIT');

    h.clientQuery.mockReset().mockResolvedValue({ rows: [] });
    await recordFailure('r1', 'unparseable_response', paid);
    expect(calls(LEDGER)).toHaveLength(0);
  });
});
