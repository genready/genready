import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SpendLimits } from './config';

const { queryMock, releaseMock, connectMock, sendAlertMock } = vi.hoisted(() => {
  const queryMock = vi.fn();
  const releaseMock = vi.fn();
  return {
    queryMock,
    releaseMock,
    connectMock: vi.fn(async () => ({ query: queryMock, release: releaseMock })),
    sendAlertMock: vi.fn(),
  };
});
vi.mock('../../db', () => ({ pool: { query: queryMock, connect: connectMock } }));
vi.mock('../opsAlert', () => ({ sendOpsAlert: sendAlertMock }));

import {
  creditsToUsd,
  fitBatch,
  getSpendStatus,
  maybeSendSpendAlert,
  readSpendUsage,
  snapshotsAllowed,
  spendLevel,
  type SpendUsage,
} from './spend';

const limits: SpendLimits = {
  capUsd: 100,
  usdPer1k: 0.4,
  billingDay: 1,
  snapshotDailyCap: 25,
  snapshotMonthlyCapUsd: 10,
};
const usage = (over: Partial<SpendUsage> = {}): SpendUsage => ({
  monthCredits: 0,
  snapshotMonthCredits: 0,
  snapshotsToday: 0,
  ...over,
});

describe('spendLevel and creditsToUsd', () => {
  it('levels at 85% and 100%', () => {
    expect(spendLevel(84.99, 100)).toBe('ok');
    expect(spendLevel(85, 100)).toBe('high');
    expect(spendLevel(99.99, 100)).toBe('high');
    expect(spendLevel(100, 100)).toBe('capped');
    expect(spendLevel(120, 100)).toBe('capped');
  });
  it('converts credits to dollars', () => {
    expect(creditsToUsd(250_000, 0.4)).toBe(100);
    expect(creditsToUsd(0, 0.4)).toBe(0);
  });
});

describe('fitBatch', () => {
  it('never passes the cap and drops snapshots at high', () => {
    const r = fitBatch(
      [
        { runId: 'a', kind: 'track', credits: 5 },
        { runId: 'b', kind: 'track', credits: 5 },
      ],
      usage({ monthCredits: 249_992 }),
      limits,
    );
    expect(r.take).toEqual(['a']); // 249,997 fits; 250,002 is over $100
    const high = fitBatch(
      [{ runId: 's', kind: 'snapshot', credits: 5 }],
      usage({ monthCredits: 215_000 }),
      limits,
    );
    expect(high.take).toEqual([]);
    expect(high.level).toBe('high');
  });

  it('keeps the order and goes on after a row that does not fit', () => {
    const r = fitBatch(
      [
        { runId: 'big', kind: 'track', credits: 5 },
        { runId: 'small', kind: 'track', credits: 4 },
        { runId: 'big2', kind: 'track', credits: 5 },
      ],
      usage({ monthCredits: 249_996 }),
      limits,
    );
    expect(r.take).toEqual(['small']);
  });

  it('takes a row that lands exactly on the cap', () => {
    const r = fitBatch(
      [{ runId: 'a', kind: 'track', credits: 5 }],
      usage({ monthCredits: 249_995 }),
      limits,
    );
    expect(r.take).toEqual(['a']);
    expect(r.level).toBe('capped');
  });

  it('calls the level capped when no engine can fit, also 1 to 3 credits below the cap', () => {
    for (const used of [249_997, 249_998, 249_999, 250_000, 260_000]) {
      const r = fitBatch([], usage({ monthCredits: used }), limits);
      expect(r.level).toBe('capped');
    }
    expect(fitBatch([], usage({ monthCredits: 249_996 }), limits).level).toBe('high');
  });

  it('is exact where cap / price is not a whole number in floating point', () => {
    // 0.1 / 0.3 * 1000 style values must not lose or gain a credit.
    const odd: SpendLimits = { ...limits, capUsd: 100, usdPer1k: 0.3 };
    const capCredits = 333_333; // floor(100 / 0.3 * 1000)
    const r = fitBatch(
      [
        { runId: 'a', kind: 'track', credits: 5 },
        { runId: 'b', kind: 'track', credits: 5 },
      ],
      usage({ monthCredits: capCredits - 5 }),
      odd,
    );
    expect(r.take).toEqual(['a']);
    const whole: SpendLimits = { ...limits, capUsd: 0.4 * 3, usdPer1k: 0.4 };
    expect(
      fitBatch([{ runId: 'a', kind: 'track', credits: 4 }], usage({ monthCredits: 2_996 }), whole)
        .take,
    ).toEqual(['a']);
    expect(
      fitBatch([{ runId: 'a', kind: 'track', credits: 5 }], usage({ monthCredits: 2_996 }), whole)
        .take,
    ).toEqual([]);
  });

  it('counts snapshot rows in the month total and the snapshot budget', () => {
    // Snapshot budget: $10 / 0.4 per 1k = 25,000 credits.
    const r = fitBatch(
      [
        { runId: 's1', kind: 'snapshot', credits: 5 },
        { runId: 's2', kind: 'snapshot', credits: 5 },
        { runId: 't', kind: 'track', credits: 5 },
      ],
      usage({ monthCredits: 100_000, snapshotMonthCredits: 24_990 }),
      limits,
    );
    expect(r.take).toEqual(['s1', 's2', 't']);
    const over = fitBatch(
      [
        { runId: 's1', kind: 'snapshot', credits: 5 },
        { runId: 's2', kind: 'snapshot', credits: 5 },
        { runId: 's3', kind: 'snapshot', credits: 5 },
        { runId: 't', kind: 'track', credits: 5 },
      ],
      usage({ monthCredits: 100_000, snapshotMonthCredits: 24_990 }),
      limits,
    );
    expect(over.take).toEqual(['s1', 's2', 't']); // s3 would make 25,005 > 25,000
  });

  it('drops snapshots that follow a track row that moved the level to high', () => {
    const r = fitBatch(
      [
        { runId: 't', kind: 'track', credits: 10 },
        { runId: 's', kind: 'snapshot', credits: 4 },
      ],
      usage({ monthCredits: 212_495 }), // 84.998 USD, high from 212,500
      limits,
    );
    expect(r.take).toEqual(['t']);
    expect(r.level).toBe('high');
  });

  it('ignores rows with a credit amount that is not a positive finite number', () => {
    const r = fitBatch(
      [
        { runId: 'nan', kind: 'track', credits: Number.NaN },
        { runId: 'neg', kind: 'track', credits: -5 },
        { runId: 'ok', kind: 'track', credits: 5 },
      ],
      usage(),
      limits,
    );
    expect(r.take).toEqual(['ok']);
  });

  it('does not mutate its inputs', () => {
    const candidates = Object.freeze([
      Object.freeze({ runId: 'a', kind: 'track' as const, credits: 5 }),
    ]);
    const u = Object.freeze(usage());
    expect(() => fitBatch(candidates, u, Object.freeze({ ...limits }))).not.toThrow();
  });
});

describe('snapshotsAllowed', () => {
  it('is true with room, false at high, capped, or without room for the cheapest engine', () => {
    expect(snapshotsAllowed(usage(), limits)).toBe(true);
    expect(snapshotsAllowed(usage({ monthCredits: 212_500 }), limits)).toBe(false); // 85 USD
    expect(snapshotsAllowed(usage({ monthCredits: 250_000 }), limits)).toBe(false);
    expect(snapshotsAllowed(usage({ snapshotMonthCredits: 24_996 }), limits)).toBe(true); // 4 credits left
    expect(snapshotsAllowed(usage({ snapshotMonthCredits: 24_997 }), limits)).toBe(false); // 3 left, cheapest is 4
    expect(snapshotsAllowed(usage({ monthCredits: 249_997 }), limits)).toBe(false); // nothing fits: capped
  });
});

describe('readSpendUsage', () => {
  beforeEach(() => {
    queryMock.mockReset();
    releaseMock.mockReset();
  });

  it('converts string sums to numbers and passes a parameterized month, day and exclusion list', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [{ month_credits: '1234', snapshot_month_credits: '55', snapshots_today: '3' }],
    });
    const client = { query: queryMock } as never;
    const now = new Date('2026-12-14T10:00:00Z');
    const r = await readSpendUsage(client, now, limits, ['11111111-1111-1111-1111-111111111111']);
    expect(r).toEqual({ monthCredits: 1234, snapshotMonthCredits: 55, snapshotsToday: 3 });
    const [text, params] = queryMock.mock.calls[0];
    expect(text).toContain('$1');
    expect(params[0]).toEqual(new Date('2026-12-01T00:00:00Z'));
    expect(params).toContainEqual(['11111111-1111-1111-1111-111111111111']);
    expect(params).toContainEqual(new Date('2026-12-14T00:00:00Z'));
    expect(params).toContainEqual(new Date('2026-12-15T00:00:00Z'));
  });

  it('treats a missing row as zero', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [{ month_credits: null, snapshot_month_credits: null, snapshots_today: null }],
    });
    expect(await readSpendUsage({ query: queryMock } as never, new Date(), limits)).toEqual(
      usage(),
    );
  });
});

describe('getSpendStatus', () => {
  beforeEach(() => {
    queryMock.mockReset();
    releaseMock.mockReset();
  });
  it('reports the level that fitBatch would report, and releases the client', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [{ month_credits: '249998', snapshot_month_credits: '0', snapshots_today: '0' }],
    });
    const s = await getSpendStatus(new Date('2026-12-14T10:00:00Z'));
    expect(s.level).toBe('capped');
    expect(s.capUsd).toBe(100);
    expect(s.usedUsd).toBeCloseTo(99.9992, 4);
    expect(releaseMock).toHaveBeenCalledTimes(1);
  });
});

describe('maybeSendSpendAlert', () => {
  const now = new Date('2026-12-14T10:00:00Z');
  beforeEach(() => {
    queryMock.mockReset();
    sendAlertMock.mockReset();
    sendAlertMock.mockResolvedValue(undefined);
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  const fresh = (rowsByLevel: Record<number, boolean>) => (text: string, params?: unknown[]) => {
    if (/INSERT INTO ai_spend_alerts/.test(text)) {
      const level = params?.[1] as number;
      return Promise.resolve({ rows: rowsByLevel[level] ? [{ level }] : [] });
    }
    return Promise.resolve({
      rows: [{ month_credits: '216000', snapshot_month_credits: '0', snapshots_today: '0' }],
    });
  };

  it('does nothing at level ok', async () => {
    await maybeSendSpendAlert('ok', now);
    expect(queryMock).not.toHaveBeenCalled();
    expect(sendAlertMock).not.toHaveBeenCalled();
  });

  it('sends the 85 alert once: no row back means no mail', async () => {
    queryMock.mockImplementation(fresh({ 85: true }));
    await maybeSendSpendAlert('high', now);
    expect(sendAlertMock).toHaveBeenCalledTimes(1);
    expect(sendAlertMock.mock.calls[0][1]).toMatch(
      /Raise CLORO_MONTHLY_CAP_USD in \.env to continue\.$/,
    );
    sendAlertMock.mockClear();
    queryMock.mockImplementation(fresh({ 85: false }));
    await maybeSendSpendAlert('high', now);
    expect(sendAlertMock).not.toHaveBeenCalled();
  });

  it('a capped call also sends the missing 85 alert', async () => {
    queryMock.mockImplementation(fresh({ 85: true, 100: true }));
    await maybeSendSpendAlert('capped', now);
    expect(sendAlertMock).toHaveBeenCalledTimes(2);
    const inserts = queryMock.mock.calls.filter(([t]) => /INSERT INTO ai_spend_alerts/.test(t));
    expect(inserts.map(([, p]) => p[1])).toEqual([85, 100]);
    expect(inserts[0][1][0]).toBe('2026-12-01');
  });

  it('inserts before it sends', async () => {
    const order: string[] = [];
    queryMock.mockImplementation((text: string, params?: unknown[]) => {
      if (/INSERT INTO ai_spend_alerts/.test(text)) order.push('insert');
      return fresh({ 85: true })(text, params);
    });
    sendAlertMock.mockImplementation(async () => {
      order.push('send');
    });
    await maybeSendSpendAlert('high', now);
    expect(order).toEqual(['insert', 'send']);
  });

  it('never throws when the database or the mailer fails', async () => {
    queryMock.mockRejectedValue(new Error('db down'));
    await expect(maybeSendSpendAlert('capped', now)).resolves.toBeUndefined();
    queryMock.mockImplementation(fresh({ 85: true, 100: true }));
    sendAlertMock.mockRejectedValue(new Error('smtp down'));
    await expect(maybeSendSpendAlert('capped', now)).resolves.toBeUndefined();
  });
});
