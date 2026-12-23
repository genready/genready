import { describe, it, expect, vi } from 'vitest';
import { PAGE_ROWS_PER_DAY } from '@shared/aiBots';
import type { CfRow } from './classify';
import type { IpLists } from './ipLists';
import { loadDay, type QueryWindow } from './loadDay';

const row = (o: Partial<CfRow>): CfRow => ({
  path: '/',
  userAgent: 'GPTBot/1.2',
  clientIp: '192.0.2.10',
  botCategory: 'ai-crawler',
  status: 200,
  originStatus: 200,
  contentType: 'html',
  securitySource: 'unknown',
  count: 1,
  sampleInterval: 1,
  ...o,
});

// No IP is on a list, so a row is confirmed only by its bot category.
const lists: IpLists = { has: () => false };
const DAY = '2026-12-22';
const fixed =
  (rows: CfRow[]): QueryWindow =>
  async () =>
    rows;

describe('loadDay totals and pages', () => {
  it('sums the rows of one bot by outcome', async () => {
    const result = await loadDay(
      DAY,
      fixed([
        row({ path: '/a', count: 4 }),
        row({ path: '/b', count: 3 }),
        row({ path: '/c', status: 404, count: 2 }),
        row({ path: '/d', status: 500, count: 5 }),
        row({ path: '/e', status: 403, originStatus: 0, securitySource: 'waf', count: 6 }),
        row({ path: '/f', status: 403, originStatus: 403, count: 7 }),
      ]),
      100,
      lists,
    );
    expect(result.totals).toEqual([
      {
        bot: 'GPTBot',
        read: 7,
        refusedCloudflare: 6,
        refusedServer: 7,
        refusedStatus: 403,
        notFound: 2,
        serverError: 5,
        unconfirmed: 0,
      },
    ]);
    expect(result.pages).toHaveLength(6);
    expect(result.estimated).toBe(false);
  });

  it('refusedStatus is the refused status with the most visits', async () => {
    const result = await loadDay(
      DAY,
      fixed([
        row({ path: '/a', status: 429, count: 3 }),
        row({ path: '/b', status: 403, count: 2 }),
        row({ path: '/c', status: 403, count: 2 }),
      ]),
      100,
      lists,
    );
    expect(result.totals[0].refusedStatus).toBe(403);
  });

  it('refusedStatus is the lower one of two statuses with equal visits', async () => {
    const rows = [
      row({ path: '/a', status: 429, count: 3 }),
      row({ path: '/b', status: 403, count: 3 }),
    ];
    for (const order of [rows, [...rows].reverse()]) {
      expect((await loadDay(DAY, fixed(order), 100, lists)).totals[0].refusedStatus).toBe(403);
    }
  });

  it.each([
    ['the server', 4, 5, 429],
    ['Cloudflare', 6, 5, 403],
    ['Cloudflare when both refused as much', 5, 5, 403],
  ])(
    'refusedStatus comes from %s, the side with more refusals',
    async (_s, waf, server, status) => {
      // No single status of the server has as many visits as the one of Cloudflare.
      const result = await loadDay(
        DAY,
        fixed([
          row({ path: '/a', status: 403, originStatus: 0, securitySource: 'waf', count: waf }),
          row({ path: '/b', status: 429, originStatus: 429, count: 3 }),
          row({ path: '/c', status: 401, originStatus: 401, count: server - 3 }),
        ]),
        100,
        lists,
      );
      expect(result.totals[0]).toMatchObject({
        refusedCloudflare: waf,
        refusedServer: server,
        refusedStatus: status,
      });
    },
  );

  it('refusedStatus is null when nothing was refused', async () => {
    const result = await loadDay(DAY, fixed([row({})]), 100, lists);
    expect(result.totals[0].refusedStatus).toBeNull();
  });

  it('a Googlebot row adds to totals and never to pages', async () => {
    const result = await loadDay(
      DAY,
      fixed([
        row({ userAgent: 'Mozilla/5.0 (compatible; Googlebot/2.1)', count: 9 }),
        row({ userAgent: 'bingbot/2.0', count: 4, path: '/x' }),
        row({ count: 2 }),
      ]),
      100,
      lists,
    );
    expect(result.totals.map((t) => [t.bot, t.read])).toEqual([
      ['GPTBot', 2],
      ['Googlebot', 9],
      ['bingbot', 4],
    ]);
    expect(result.pages.map((p) => p.bot)).toEqual(['GPTBot']);
  });

  it('an unconfirmed row adds only to unconfirmed', async () => {
    const result = await loadDay(DAY, fixed([row({ botCategory: '', count: 8 })]), 100, lists);
    expect(result.totals).toEqual([
      {
        bot: 'GPTBot',
        read: 0,
        refusedCloudflare: 0,
        refusedServer: 0,
        refusedStatus: null,
        notFound: 0,
        serverError: 0,
        unconfirmed: 8,
      },
    ]);
    expect(result.pages).toEqual([]);
  });

  it('drops rows that are no visit of a known bot to a page', async () => {
    const result = await loadDay(
      DAY,
      fixed([row({ userAgent: 'curl/8' }), row({ path: '/logo.png', contentType: 'png' })]),
      100,
      lists,
    );
    expect(result).toEqual({ totals: [], pages: [], estimated: false });
  });

  it('adds the visits of the same page, status and outcome', async () => {
    const result = await loadDay(
      DAY,
      fixed([row({ path: '/a', count: 2 }), row({ path: '/a', count: 3, clientIp: '192.0.2.11' })]),
      100,
      lists,
    );
    expect(result.pages).toEqual([
      { bot: 'GPTBot', path: '/a', status: 200, outcome: 'read', visits: 5 },
    ]);
  });

  it('keeps the 2,000 pages with most visits and counts all 2,100 in the totals', async () => {
    const rows = Array.from({ length: 2100 }, (_, i) => row({ path: `/p${i}`, count: i + 1 }));
    const result = await loadDay(DAY, fixed(rows), 100_000, lists);
    expect(PAGE_ROWS_PER_DAY).toBe(2000);
    expect(result.pages).toHaveLength(2000);
    expect(Math.min(...result.pages.map((p) => p.visits))).toBe(101);
    expect(result.pages[0].visits).toBe(2100);
    expect(result.totals[0].read).toBe((2100 * 2101) / 2);
  });
});

describe('loadDay windows', () => {
  const at = (iso: string) => new Date(iso).getTime();

  it('splits a full day in two halves and keeps the rows of the halves only', async () => {
    const query = vi.fn<QueryWindow>(async (from, to) => {
      const hours = (to.getTime() - from.getTime()) / 3_600_000;
      return Array.from({ length: hours === 24 ? 3 : 2 }, (_, i) =>
        row({ path: `/${from.getUTCHours()}-${i}` }),
      );
    });
    const result = await loadDay(DAY, query, 3, lists);
    expect(query).toHaveBeenCalledTimes(3);
    expect(query.mock.calls[0].map((d) => d.getTime())).toEqual([
      at('2026-12-22T00:00:00Z'),
      at('2026-12-23T00:00:00Z'),
    ]);
    expect(query.mock.calls[1].map((d) => d.getTime())).toEqual([
      at('2026-12-22T00:00:00Z'),
      at('2026-12-22T12:00:00Z'),
    ]);
    expect(query.mock.calls[2].map((d) => d.getTime())).toEqual([
      at('2026-12-22T12:00:00Z'),
      at('2026-12-23T00:00:00Z'),
    ]);
    expect(result.totals[0].read).toBe(4);
    expect(result.estimated).toBe(false);
  });

  it('goes down to 24 one-hour windows when every window is full, and marks the day an estimate', async () => {
    const calls: [Date, Date][] = [];
    const query: QueryWindow = async (from, to) => {
      calls.push([from, to]);
      return [row({ path: `/${from.toISOString()}-${to.toISOString()}` })];
    };
    const result = await loadDay(DAY, query, 1, lists);
    const hourly = calls.filter(([f, t]) => t.getTime() - f.getTime() === 3_600_000);
    expect(hourly).toHaveLength(24);
    for (const [f, t] of calls) {
      expect(f.getTime() % 3_600_000).toBe(0);
      expect(t.getTime() % 3_600_000).toBe(0);
    }
    // The rows of a full window are thrown away; only the 24 one-hour windows stay.
    expect(result.totals[0].read).toBe(24);
    expect(result.estimated).toBe(true);
  });

  /** 3 rows for a window that holds 05:00 to 06:00, else 1 row. The limit of 3 splits it. */
  const fullAtFive =
    (count: number, other: Partial<CfRow>): QueryWindow =>
    async (from, to) => {
      const five = at('2026-12-22T05:00:00Z');
      const full = from.getTime() <= five && to.getTime() > five;
      return full ? [1, 2, 3].map(() => row({ count })) : [row(other)];
    };

  it('one full hour among windows that are not full makes the day an estimate', async () => {
    const query = vi.fn(fullAtFive(10, { count: 10 }));
    const result = await loadDay(DAY, query, 3, lists);
    // Full: 0-24, 0-12, 0-6, 3-6, 4-6 and 5-6. Not full: 12-24, 6-12, 0-3, 3-4 and 4-5.
    expect(query).toHaveBeenCalledTimes(11);
    // The 3 rows of the full hour stay, and one row of each of the 5 other windows.
    expect(result.totals[0].read).toBe(80);
    expect(result.pages).toEqual([
      { bot: 'GPTBot', path: '/', status: 200, outcome: 'read', visits: 80 },
    ]);
    expect(result.estimated).toBe(true);
  });

  it('a full hour is an estimate also when the sampled share is small', async () => {
    const query = fullAtFive(100, { count: 1, sampleInterval: 5 });
    const result = await loadDay(DAY, query, 3, lists);
    // 5 of 305 visits are sampled: 1.6%.
    expect(result.totals[0].read).toBe(305);
    expect(result.estimated).toBe(true);
    // The same rows in one window that is not full are no estimate.
    const rows = [row({ count: 300 }), row({ count: 5, sampleInterval: 5 })];
    expect((await loadDay(DAY, fixed(rows), 3, lists)).estimated).toBe(false);
  });

  it('sums a window before it asks for the next one, and lets other work run', async () => {
    const seen: string[] = [];
    const spy: IpLists = { has: (_list, ip) => (seen.push(ip), true) };
    const before: { seen: string[]; otherWork: number }[] = [];
    let otherWork = 0;
    const query: QueryWindow = async (from, to) => {
      before.push({ seen: [...seen], otherWork });
      setImmediate(() => otherWork++);
      const hours = (to.getTime() - from.getTime()) / 3_600_000;
      const rows = [row({ clientIp: `half-${from.getUTCHours()}` })];
      return hours === 24 ? [...rows, ...rows] : rows;
    };
    await loadDay(DAY, query, 2, spy);
    expect(before).toEqual([
      { seen: [], otherWork: 0 },
      // The rows of the full day are thrown away, not summed.
      { seen: [], otherWork: 1 },
      { seen: ['half-0'], otherWork: 2 },
    ]);
    expect(seen).toEqual(['half-0', 'half-12']);
  });

  it('splits a window of an odd number of hours on a whole hour', async () => {
    const calls: number[] = [];
    const query: QueryWindow = async (from, to) => {
      const hours = (to.getTime() - from.getTime()) / 3_600_000;
      calls.push(hours);
      return hours > 1 ? [row({}), row({})] : [row({})];
    };
    await loadDay(DAY, query, 2, lists);
    expect(calls.every((h) => Number.isInteger(h))).toBe(true);
  });

  it('passes a query error through', async () => {
    const boom = new Error('cloudflare down');
    await expect(loadDay(DAY, async () => Promise.reject(boom), 10, lists)).rejects.toBe(boom);
  });

  it('rejects a day that is not YYYY-MM-DD', async () => {
    await expect(loadDay('22-12-2026', fixed([]), 10, lists)).rejects.toThrow();
  });
});

describe('loadDay estimated', () => {
  it('is false when exactly 10% of the visits come from sampled rows', async () => {
    const result = await loadDay(
      DAY,
      fixed([row({ count: 90 }), row({ path: '/s', count: 10, sampleInterval: 5 })]),
      100,
      lists,
    );
    expect(result.estimated).toBe(false);
  });

  it('is true at 11%', async () => {
    const result = await loadDay(
      DAY,
      fixed([row({ count: 89 }), row({ path: '/s', count: 11, sampleInterval: 5 })]),
      100,
      lists,
    );
    expect(result.estimated).toBe(true);
  });

  it('counts unconfirmed rows and ignores rows that classify drops', async () => {
    const result = await loadDay(
      DAY,
      fixed([
        row({ count: 85 }),
        row({ botCategory: '', count: 5, sampleInterval: 2 }),
        row({ userAgent: 'curl/8', count: 1000, sampleInterval: 9 }),
      ]),
      100,
      lists,
    );
    // 5 of 90 visits: 5.6%
    expect(result.estimated).toBe(false);
  });

  it('is false for a day with no visits', async () => {
    expect((await loadDay(DAY, fixed([]), 100, lists)).estimated).toBe(false);
  });
});
