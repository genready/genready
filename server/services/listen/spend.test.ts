import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ListenLimits } from './config';

const { queryMock } = vi.hoisted(() => ({ queryMock: vi.fn() }));
vi.mock('../../db', () => ({ pool: { query: queryMock, connect: vi.fn() } }));
vi.mock('../opsAlert', () => ({ sendOpsAlert: vi.fn() }));

import {
  canSpend,
  LISTEN_SPEND_KINDS,
  listenLevel,
  listenUsedUsd,
  lockListenSpend,
  recordListenSpend,
} from './spend';

const limits: ListenLimits = { capUsd: 50, usdPer1kRecords: 1.5, usdPer1kSerp: 1.5, billingDay: 1 };
const now = new Date('2026-12-14T10:00:00Z');
const client = () => ({ query: queryMock }) as never;

describe('listenLevel', () => {
  it('levels at 85% and 100% of the cap', () => {
    expect(listenLevel(10, limits)).toBe('ok');
    expect(listenLevel(42.5, limits)).toBe('high');
    expect(listenLevel(49.99, limits)).toBe('high');
    expect(listenLevel(50, limits)).toBe('capped');
    expect(listenLevel(80, limits)).toBe('capped');
  });
});

describe('LISTEN_SPEND_KINDS', () => {
  it('names the 2 ledger kinds, short enough for the column', () => {
    expect(LISTEN_SPEND_KINDS).toEqual({ records: 'listen', serp: 'listen_serp' });
    for (const kind of Object.values(LISTEN_SPEND_KINDS))
      expect(kind.length).toBeLessThanOrEqual(16);
  });
});

describe('listenUsedUsd and canSpend', () => {
  beforeEach(() => queryMock.mockReset());

  it('sums the 2 kinds from the billing day and prices each kind', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [
        { kind: 'listen', credits: '10000' },
        { kind: 'listen_serp', credits: '2000' },
      ],
    });
    const used = await listenUsedUsd(client(), now, limits);
    expect(used).toBeCloseTo(18, 9);
    const [text, params] = queryMock.mock.calls[0];
    expect(text).toContain('ai_spend_daily');
    expect(params).toEqual(['2026-12-01', ['listen', 'listen_serp']]);
  });

  it('is 0 without rows and throws on a sum that is not a number', async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });
    expect(await listenUsedUsd(client(), now, limits)).toBe(0);
    queryMock.mockResolvedValueOnce({ rows: [{ kind: 'listen', credits: 'abc' }] });
    await expect(listenUsedUsd(client(), now, limits)).rejects.toThrow();
  });

  it('allows an estimate that stays at or under the cap', async () => {
    // used 48 USD = 32000 records
    const rows = [{ kind: 'listen', credits: '32000' }];
    queryMock.mockResolvedValue({ rows });
    expect(await canSpend(client(), now, limits, { records: 1000, serp: 0 })).toBe(true); // 49.5
    expect(await canSpend(client(), now, limits, { records: 1333, serp: 0 })).toBe(true);
    expect(await canSpend(client(), now, limits, { records: 1400, serp: 0 })).toBe(false); // 50.1
    expect(await canSpend(client(), now, limits, { records: 0, serp: 1400 })).toBe(false);
  });

  it('refuses when the month is already at the cap', async () => {
    queryMock.mockResolvedValue({ rows: [{ kind: 'listen', credits: '33334' }] });
    expect(await canSpend(client(), now, limits, { records: 0, serp: 0 })).toBe(false);
  });
});

describe('recordListenSpend', () => {
  beforeEach(() => queryMock.mockReset());

  it('upserts one ledger row for each kind that has a count', async () => {
    queryMock.mockResolvedValue({ rows: [] });
    await recordListenSpend(client(), now, { records: 120, serp: 3 });
    expect(queryMock).toHaveBeenCalledTimes(2);
    expect(queryMock.mock.calls[0][0]).toContain('ON CONFLICT (day, kind) DO UPDATE');
    expect(queryMock.mock.calls[0][1]).toEqual(['2026-12-14', 'listen', 120]);
    expect(queryMock.mock.calls[1][1]).toEqual(['2026-12-14', 'listen_serp', 3]);
  });

  it('writes nothing for 0 and rejects a negative or fractional count', async () => {
    await recordListenSpend(client(), now, { records: 0, serp: 0 });
    expect(queryMock).not.toHaveBeenCalled();
    await expect(recordListenSpend(client(), now, { records: -1, serp: 0 })).rejects.toThrow(
      RangeError,
    );
    await expect(recordListenSpend(client(), now, { records: 0, serp: 1.5 })).rejects.toThrow(
      RangeError,
    );
    expect(queryMock).not.toHaveBeenCalled();
  });
});

describe('lockListenSpend', () => {
  it('takes the transaction advisory lock of Listen', async () => {
    queryMock.mockReset();
    queryMock.mockResolvedValue({ rows: [] });
    await lockListenSpend(client());
    expect(queryMock).toHaveBeenCalledTimes(1);
    expect(queryMock.mock.calls[0][0]).toContain(`pg_advisory_xact_lock(hashtext('listen_spend'))`);
  });
});
