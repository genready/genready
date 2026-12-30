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
  recordCharge,
  recordSnapshotStart,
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
  const row = (over: Record<string, unknown> = {}) => ({
    month_credits: '1234',
    snapshot_month_credits: '55',
    snapshots_today: '3',
    ...over,
  });

  it('reads the ledger and the reservations, converts string sums, and parameterizes month, day and exclusions', async () => {
    queryMock.mockResolvedValueOnce({ rows: [row()] });
    const now = new Date('2026-12-14T10:00:00Z');
    const r = await readSpendUsage({ query: queryMock } as never, now, limits, [
      '11111111-1111-1111-1111-111111111111',
    ]);
    expect(r).toEqual({ monthCredits: 1234, snapshotMonthCredits: 55, snapshotsToday: 3 });
    const [text, params] = queryMock.mock.calls[0];
    expect(text).toContain('ai_spend_daily');
    expect(text).not.toContain('ai_snapshots');
    expect(text).not.toContain('credits_charged');
    expect(params).toEqual([
      '2026-12-01',
      ['11111111-1111-1111-1111-111111111111'],
      '2026-12-14',
      ['track', 'snapshot'],
    ]);
    expect(text).toContain('kind = ANY($4::text[])');
  });

  it('throws instead of counting a missing row, or a sum that is not a number, as 0', async () => {
    const client = { query: queryMock } as never;
    queryMock.mockResolvedValueOnce({ rows: [] });
    await expect(readSpendUsage(client, new Date(), limits)).rejects.toThrow();
    for (const bad of [null, undefined, 'abc', 'NaN', 'Infinity', '-5']) {
      queryMock.mockResolvedValueOnce({ rows: [row({ month_credits: bad })] });
      await expect(readSpendUsage(client, new Date(), limits)).rejects.toThrow();
    }
    queryMock.mockResolvedValueOnce({ rows: [row({ snapshots_today: undefined })] });
    await expect(readSpendUsage(client, new Date(), limits)).rejects.toThrow();
  });

  it('accepts zero sums', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [row({ month_credits: '0', snapshot_month_credits: 0, snapshots_today: '0' })],
    });
    expect(await readSpendUsage({ query: queryMock } as never, new Date(), limits)).toEqual(
      usage(),
    );
  });
});

describe('recordCharge and recordSnapshotStart', () => {
  const now = new Date('2026-12-14T23:59:59Z');
  beforeEach(() => queryMock.mockReset());
  const client = () => ({ query: queryMock }) as never;

  it('adds the credits to the row of the UTC day and kind with one upsert', async () => {
    queryMock.mockResolvedValue({ rows: [] });
    await recordCharge(client(), now, 'track', 5);
    const [text, params] = queryMock.mock.calls[0];
    expect(text).toMatch(/INSERT INTO ai_spend_daily/);
    expect(text).toMatch(
      /ON CONFLICT \(day, kind\) DO UPDATE SET credits = ai_spend_daily\.credits \+ EXCLUDED\.credits/,
    );
    expect(params).toEqual(['2026-12-14', 'track', 5]);
  });

  it('writes nothing for 0 credits and throws for a negative or non-integer value', async () => {
    await recordCharge(client(), now, 'track', 0);
    expect(queryMock).not.toHaveBeenCalled();
    for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(recordCharge(client(), now, 'track', bad)).rejects.toThrow();
    }
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('records a snapshot start as one more snapshot of the day', async () => {
    queryMock.mockResolvedValue({ rows: [] });
    await recordSnapshotStart(client(), now);
    const [text, params] = queryMock.mock.calls[0];
    expect(text).toMatch(/snapshots_started = ai_spend_daily\.snapshots_started \+ 1/);
    expect(params).toEqual(['2026-12-14', 'snapshot']);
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

  /** monthCredits 216,000 is $86.40 of $100: 86.4%. */
  const fresh =
    (rowsByLevel: Record<number, boolean>, monthCredits = '216000') =>
    (text: string, params?: unknown[]) => {
      if (/INSERT INTO ai_spend_alerts/.test(text)) {
        const level = params?.[1] as number;
        return Promise.resolve({ rows: rowsByLevel[level] ? [{ level }] : [] });
      }
      if (/DELETE FROM ai_spend_alerts/.test(text)) return Promise.resolve({ rows: [] });
      if (/FROM ai_snapshots/.test(text)) return Promise.resolve({ rows: [{ waiting: '12' }] });
      return Promise.resolve({
        rows: [{ month_credits: monthCredits, snapshot_month_credits: '0', snapshots_today: '0' }],
      });
    };
  const deletes = () => queryMock.mock.calls.filter(([t]) => /DELETE FROM ai_spend_alerts/.test(t));

  const inserts = () => queryMock.mock.calls.filter(([t]) => /INSERT INTO ai_spend_alerts/.test(t));

  it('warns at 70% of the cap, and not before', async () => {
    queryMock.mockImplementation(fresh({ 70: true }, '172500')); // 69%
    await maybeSendSpendAlert('ok', now);
    expect(sendAlertMock).not.toHaveBeenCalled();
    queryMock.mockImplementation(fresh({ 70: true }, '175000')); // 70%
    await maybeSendSpendAlert('ok', now);
    expect(sendAlertMock).toHaveBeenCalledTimes(1);
    expect(sendAlertMock.mock.calls[0][0]).toBe('AI tracking spend 70%');
    queryMock.mockImplementation(fresh({ 70: false }, '175000'));
    await maybeSendSpendAlert('ok', now);
    expect(sendAlertMock).toHaveBeenCalledTimes(1);
  });

  it('the 70% mail names the credits left, the waiting snapshots and the next step', async () => {
    queryMock.mockImplementation(fresh({ 70: true }, '175000'));
    await maybeSendSpendAlert('ok', now);
    const text = sendAlertMock.mock.calls[0][1] as string;
    expect(text).toContain('$70.00 of the $100.00 cap');
    expect(text).toContain('75,000 credits are left');
    expect(text).toContain('Free snapshots in the queue: 12');
    expect(text).toContain('buy a larger cloro plan');
    for (const name of [
      'CLORO_MONTHLY_CAP_USD',
      'CLORO_USD_PER_1K_CREDITS',
      'AI_SNAPSHOT_MONTHLY_CAP_USD',
    ])
      expect(text).toContain(name);
  });

  it('sends the 70% mail also when the queue cannot be counted', async () => {
    queryMock.mockImplementation((text: string, params?: unknown[]) =>
      /FROM ai_snapshots/.test(text)
        ? Promise.reject(new Error('read failed'))
        : fresh({ 70: true }, '175000')(text, params),
    );
    await maybeSendSpendAlert('ok', now);
    expect(sendAlertMock.mock.calls[0][1]).toContain('Free snapshots in the queue: unknown');
  });

  it('sends the 85 alert once: no row back means no mail', async () => {
    queryMock.mockImplementation(fresh({ 85: true }));
    await maybeSendSpendAlert('high', now);
    expect(sendAlertMock).toHaveBeenCalledTimes(1);
    const text = sendAlertMock.mock.calls[0][1] as string;
    expect(text).toContain('buy a larger cloro plan');
    expect(text).toContain('has passed 85% of the cap');
    sendAlertMock.mockClear();
    queryMock.mockImplementation(fresh({ 85: false }));
    await maybeSendSpendAlert('high', now);
    expect(sendAlertMock).not.toHaveBeenCalled();
  });

  it('a later level also sends the missing earlier ones', async () => {
    queryMock.mockImplementation(fresh({ 70: true, 85: true, 100: true }));
    await maybeSendSpendAlert('high', now);
    expect(inserts().map(([, p]) => p[1])).toEqual([70, 85]);
    expect(sendAlertMock).toHaveBeenCalledTimes(2);
    queryMock.mockClear();
    sendAlertMock.mockClear();
    await maybeSendSpendAlert('capped', now);
    expect(sendAlertMock).toHaveBeenCalledTimes(3);
    expect(inserts().map(([, p]) => p[1])).toEqual([70, 85, 100]);
    expect(inserts()[0][1][0]).toBe('2026-12-01');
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
    expect(order).toEqual(['insert', 'insert', 'send']);
  });

  it('never throws when the database or the mailer fails', async () => {
    queryMock.mockRejectedValue(new Error('db down'));
    await expect(maybeSendSpendAlert('capped', now)).resolves.toBeUndefined();
    await expect(maybeSendSpendAlert('ok', now)).resolves.toBeUndefined();
    queryMock.mockImplementation(fresh({ 85: true, 100: true }));
    sendAlertMock.mockRejectedValue(new Error('smtp down'));
    await expect(maybeSendSpendAlert('capped', now)).resolves.toBeUndefined();
  });

  describe('after the cap is raised in the middle of a month', () => {
    it('at level ok it deletes the alert rows of the month that are over 5 points above the used percentage, and sends nothing', async () => {
      queryMock.mockImplementation(fresh({}, '150000')); // $60 of $100 = 60%
      await maybeSendSpendAlert('ok', now);
      expect(deletes()).toHaveLength(1);
      const [text, params] = deletes()[0];
      expect(params[0]).toBe('2026-12-01');
      expect(params[1]).toBeCloseTo(60, 5);
      expect(text).toMatch(/level = 100 AND \$2::float8 < 95/);
      expect(text).toMatch(/level = 85 AND \$2::float8 < 80/);
      expect(text).toMatch(/level = 70 AND \$2::float8 < 65/);
      expect(sendAlertMock).not.toHaveBeenCalled();
      expect(queryMock.mock.calls.some(([t]) => /INSERT INTO ai_spend_alerts/.test(t))).toBe(false);
    });

    it('deletes before it claims at level high', async () => {
      const order: string[] = [];
      queryMock.mockImplementation((text: string, params?: unknown[]) => {
        if (/DELETE FROM ai_spend_alerts/.test(text)) order.push('delete');
        if (/INSERT INTO ai_spend_alerts/.test(text)) order.push('insert');
        return fresh({ 85: true })(text, params);
      });
      await maybeSendSpendAlert('high', now);
      expect(order).toEqual(['delete', 'insert', 'insert']);
    });

    it('does not delete on a capped call, so the level 100 row stays', async () => {
      queryMock.mockImplementation(fresh({ 85: false, 100: false }, '250000'));
      await maybeSendSpendAlert('capped', now);
      expect(deletes()).toHaveLength(0);
    });

    it('deletes nothing when the used amount cannot be read', async () => {
      queryMock.mockImplementation((text: string) =>
        /ai_spend_daily/.test(text)
          ? Promise.reject(new Error('read failed'))
          : Promise.resolve({ rows: [] }),
      );
      await maybeSendSpendAlert('ok', now);
      expect(deletes()).toHaveLength(0);
      expect(sendAlertMock).not.toHaveBeenCalled();
    });
  });
});
