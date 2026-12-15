import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SpendLimits } from './config';

/**
 * The decisions of the run queue, on a mocked pool. The SQL itself is proven by
 * server/tests/aiTrackingQueue.db.test.ts on a real database.
 */
const h = vi.hoisted(() => {
  const clientQuery = vi.fn();
  const release = vi.fn();
  return {
    poolQuery: vi.fn(),
    clientQuery,
    release,
    connect: vi.fn(async () => ({ query: clientQuery, release })),
    alert: vi.fn(),
  };
});
vi.mock('../../db', () => ({ pool: { query: h.poolQuery, connect: h.connect }, db: {} }));
vi.mock('../usageService', () => ({
  resolveEffectivePlan: (plan?: string | null, role?: string) =>
    role === 'admin' ? 'internal' : plan || 'free',
}));
vi.mock('./spend', async (original) => ({
  ...(await original<typeof import('./spend')>()),
  maybeSendSpendAlert: h.alert,
}));

import { claimRuns, markSubmitted, planDueRuns, releaseRuns } from './queue';

type Call = [string, unknown[]?];
const limits: SpendLimits = {
  capUsd: 100, // 250,000 credits
  usdPer1k: 0.4,
  billingDay: 1,
  snapshotDailyCap: 25,
  snapshotMonthlyCapUsd: 10, // 25,000 credits
};
const callsWith = (mock: typeof h.poolQuery, part: string): Call[] =>
  (mock.mock.calls as unknown as Call[]).filter(([text]) => text.includes(part));

beforeEach(() => {
  for (const mock of [h.poolQuery, h.clientQuery, h.release, h.alert]) mock.mockReset();
  h.connect.mockClear();
  h.alert.mockResolvedValue(undefined);
});

describe('planDueRuns', () => {
  const profile = (over: Record<string, unknown> = {}) => ({
    domain_id: 'd1',
    schedule: 'mwf',
    slot_minute: 600,
    next_run_date: '2026-12-14',
    plan: 'pro',
    role: 'user',
    ...over,
  });
  const withProfiles = (...rows: unknown[]) =>
    h.poolQuery.mockImplementation(async (text: string) => {
      if (text.includes('FROM ai_tracking_profiles')) return { rows };
      if (text.includes('INSERT INTO ai_tracking_runs')) return { rows: [], rowCount: 8 };
      return { rows: [], rowCount: 1 };
    });
  const inserts = () => callsWith(h.poolQuery, 'INSERT INTO ai_tracking_runs');
  const nextDates = () => callsWith(h.poolQuery, 'SET next_run_date').map(([, params]) => params);
  const MONDAY_SLOT = new Date('2026-12-14T10:00:00Z');

  it('planDueRuns skips a missed day instead of making it up', async () => {
    withProfiles(profile({ next_run_date: '2026-12-11' }));
    expect(await planDueRuns(new Date('2026-12-15T12:00:00Z'))).toBe(0);
    expect(inserts()).toHaveLength(0);
    expect(nextDates()).toEqual([['d1', '2026-12-16']]);
  });

  it('planDueRuns waits for the slot minute on a run day', async () => {
    withProfiles(profile());
    expect(await planDueRuns(new Date('2026-12-14T09:59:59Z'))).toBe(0);
    expect(inserts()).toHaveLength(0);
    expect(nextDates()).toHaveLength(0);

    expect(await planDueRuns(MONDAY_SLOT)).toBe(8);
    expect(inserts()).toHaveLength(1);
    expect(inserts()[0][1]?.slice(0, 3)).toEqual(['d1', '2026-12-14', 'track']);
    expect(nextDates()).toEqual([['d1', '2026-12-16']]);
  });

  it('reads the day and the minute in UTC', async () => {
    withProfiles(profile({ slot_minute: 0 }));
    // 01:30 on December 15 in Sofia is still December 14, 23:30 UTC.
    expect(await planDueRuns(new Date('2026-12-15T01:30:00+02:00'))).toBe(8);
    expect(inserts()[0][1]?.[1]).toBe('2026-12-14');
  });

  it('plans a profile without a next run date from today', async () => {
    withProfiles(profile({ next_run_date: null }));
    expect(await planDueRuns(MONDAY_SLOT)).toBe(0);
    expect(nextDates()).toEqual([['d1', '2026-12-14']]);
  });

  it('leaves out an owner without the tracking feature', async () => {
    withProfiles(
      profile({ plan: 'free' }),
      profile({ domain_id: 'd2', plan: 'free', role: 'admin' }),
    );
    expect(await planDueRuns(MONDAY_SLOT)).toBe(8);
    expect(inserts().map(([, params]) => params?.[0])).toEqual(['d2']);
  });

  it('stores the error of one profile and continues with the next one', async () => {
    withProfiles(profile({ domain_id: 'bad' }), profile({ domain_id: 'good' }));
    const answer = h.poolQuery.getMockImplementation()!;
    h.poolQuery.mockImplementation(async (text: string, params: unknown[]) => {
      if (text.includes('INSERT INTO ai_tracking_runs') && params[0] === 'bad') {
        throw Object.assign(new Error('secret detail'), { code: '40P01' });
      }
      // The database can also refuse to store the error. The loop still continues.
      if (text.includes('SET last_error')) throw new Error('down');
      return answer(text, params);
    });
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await planDueRuns(MONDAY_SLOT)).toBe(8);
    expect(callsWith(h.poolQuery, 'SET last_error = $2')[0][1]).toEqual([
      'bad',
      'plan failed: 40P01',
    ]);
    expect(nextDates()).toEqual([['good', '2026-12-16']]);
    expect(JSON.stringify(log.mock.calls)).not.toContain('secret detail');
    log.mockRestore();
  });
});

describe('claimRuns', () => {
  const NOW = new Date('2026-12-14T10:00:00Z');
  const row = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    domain_id: 'd1',
    engine: 'chatgpt',
    kind: 'track',
    attempts: 0,
    status: 'pending',
    prompt_text: 'p',
    search_query: 'q',
    country: 'US',
    language: null,
    ...over,
  });
  interface World {
    month?: number;
    snapshot?: number;
    reclaimable?: string[];
    rows?: ReturnType<typeof row>[];
    /** Credits each excluded run id holds in month and snapshot sums. */
    held?: Record<string, number>;
  }
  const world = ({ month = 0, snapshot = 0, reclaimable = [], rows = [], held = {} }: World) => {
    h.poolQuery.mockResolvedValue({ rows: [] });
    h.clientQuery.mockImplementation(async (text: string, params: unknown[] = []) => {
      if (text.includes('AS month_credits')) {
        const freed = (params[1] as string[]).reduce((sum, id) => sum + (held[id] ?? 0), 0);
        return {
          rows: [
            {
              month_credits: String(month - freed),
              snapshot_month_credits: String(Math.max(0, snapshot - freed)),
              snapshots_today: '0',
            },
          ],
        };
      }
      if (text.includes('AS reclaimable_id')) {
        return { rows: reclaimable.map((id) => ({ reclaimable_id: id })) };
      }
      if (text.includes('LIMIT')) return { rows };
      return { rows: [], rowCount: 0 };
    });
  };
  const texts = () => (h.clientQuery.mock.calls as unknown as Call[]).map(([text]) => text);
  const at = (part: string) => texts().findIndex((text) => text.includes(part));
  const selectParams = () => callsWith(h.clientQuery, 'LIMIT')[0][1] as unknown[];

  it('reads the owners before the transaction and the usage before the select', async () => {
    world({ rows: [row('r1')] });
    const { runs, level } = await claimRuns(NOW, 10, limits);
    expect(runs.map((r) => r.runId)).toEqual(['r1']);
    expect(level).toBe('ok');
    expect(h.poolQuery.mock.invocationCallOrder[0]).toBeLessThan(
      h.connect.mock.invocationCallOrder[0],
    );
    expect(h.poolQuery).toHaveBeenCalledTimes(1);
    expect(at('BEGIN')).toBe(0);
    expect(at('pg_advisory_xact_lock')).toBe(1);
    expect(at("SET status = 'skipped'")).toBeLessThan(at('AS month_credits'));
    expect(at('AS month_credits')).toBeLessThan(at('LIMIT'));
    expect(texts().at(-1)).toBe('COMMIT');
    expect(h.release).toHaveBeenCalledTimes(1);
  });

  it('resolves each owner once and passes the owners without the feature to the skip', async () => {
    world({});
    h.poolQuery.mockResolvedValue({
      rows: [
        { id: 'u-free', plan: 'free', role: 'user' },
        { id: 'u-pro', plan: 'pro', role: 'user' },
        { id: 'u-admin', plan: 'free', role: 'admin' },
      ],
    });
    await claimRuns(NOW, 10, limits);
    const params = callsWith(h.clientQuery, "SET status = 'skipped'")[0][1];
    expect(params).toEqual([NOW, ['u-free'], '2026-12-13']);
  });

  it('leaves snapshot rows out of the select at 85% of the cap', async () => {
    world({ month: 212_500 });
    expect((await claimRuns(NOW, 10, limits)).level).toBe('high');
    expect(selectParams()[1]).toBe(false);
  });

  it('leaves snapshot rows out of the select when the snapshot budget is used', async () => {
    world({ month: 25_000, snapshot: 25_000 });
    await claimRuns(NOW, 10, limits);
    expect(selectParams()[1]).toBe(false);
  });

  it('offers snapshot rows when there is room', async () => {
    world({});
    await claimRuns(NOW, 10, limits);
    expect(selectParams()[1]).toBe(true);
  });

  it('reclaims a row at the cap: its own reservation does not count twice', async () => {
    world({
      month: 250_000,
      held: { old: 5 },
      reclaimable: ['old'],
      rows: [row('old', { status: 'submitted' }), row('new')],
    });
    const { runs, level } = await claimRuns(NOW, 10, limits);
    expect(runs.map((r) => r.runId)).toEqual(['old']);
    expect(level).toBe('capped');
  });

  it('counts the reservation of a reclaimed row that is not taken', async () => {
    // Without the held snapshot reservation there is room for exactly one track row.
    world({
      month: 250_000,
      held: { snap: 5 },
      reclaimable: ['snap'],
      rows: [row('snap', { status: 'submitted', kind: 'snapshot' }), row('track')],
    });
    const { runs, level } = await claimRuns(NOW, 10, limits);
    expect(runs).toEqual([]);
    expect(level).toBe('capped');
    expect(at("SET status = 'submitted'")).toBe(-1);
  });

  it('sends the level to the alert after COMMIT, also when nothing is claimed', async () => {
    world({});
    expect(await claimRuns(NOW, 10, limits)).toEqual({ runs: [], level: 'ok' });
    expect(h.alert).toHaveBeenCalledExactlyOnceWith('ok', NOW);
    expect(h.alert.mock.invocationCallOrder[0]).toBeGreaterThan(
      h.release.mock.invocationCallOrder[0],
    );
  });

  it('rolls back, releases the client and throws when a statement fails', async () => {
    world({});
    const answer = h.clientQuery.getMockImplementation()!;
    h.clientQuery.mockImplementation(async (text: string, params: unknown[]) => {
      if (text.includes('LIMIT')) throw new Error('boom');
      return answer(text, params);
    });
    await expect(claimRuns(NOW, 10, limits)).rejects.toThrow('boom');
    expect(texts().at(-1)).toBe('ROLLBACK');
    expect(h.release).toHaveBeenCalledExactlyOnceWith(false);
    expect(h.alert).not.toHaveBeenCalled();
  });
});

describe('releaseRuns', () => {
  it('makes no query for an empty list', async () => {
    await releaseRuns([]);
    expect(h.poolQuery).not.toHaveBeenCalled();
  });
});

describe('markSubmitted', () => {
  it('logs the run id when the task id was not stored', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    h.poolQuery.mockResolvedValue({ rows: [], rowCount: 1 });
    await markSubmitted('r1', 'task-1', 'r1:0');
    expect(log).not.toHaveBeenCalled();
    h.poolQuery.mockResolvedValue({ rows: [], rowCount: 0 });
    await markSubmitted('r1', 'task-1', 'r1:0');
    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0][0])).toMatch(/^\[ai-tracking\].*r1/);
    log.mockRestore();
  });
});
