import { describe, it, expect, vi, beforeEach } from 'vitest';

// getHelpInsights runs two grouped queries over app_events. The database is
// mocked as a chainable builder; what matters here is that each query is
// filtered and bounded, and that the rows come back unchanged in the shape the
// admin card reads.

const { selectCalls } = vi.hoisted(() => ({
  selectCalls: [] as { where?: unknown; limit?: number; rows: unknown[] }[],
}));

vi.mock('../db', () => {
  const results = [
    [{ query: 'x402', searches: 3, zeroResults: 3, lastSearchedAt: '2026-09-28' }],
    [{ slug: 'llms-txt-file', helpful: 4, notHelpful: 1 }],
  ];
  return {
    pool: {},
    db: {
      select: () => {
        const call: { where?: unknown; limit?: number; rows: unknown[] } = {
          rows: results[selectCalls.length] ?? [],
        };
        selectCalls.push(call);
        const chain = {
          from: () => chain,
          where: (w: unknown) => {
            call.where = w;
            return chain;
          },
          groupBy: () => chain,
          orderBy: () => chain,
          limit: (n: number) => {
            call.limit = n;
            return Promise.resolve(call.rows);
          },
        };
        return chain;
      },
    },
  };
});

import { getHelpInsights } from './analyticsService';

beforeEach(() => {
  selectCalls.length = 0;
});

describe('getHelpInsights', () => {
  it('returns searches and feedback in the shape the admin card reads', async () => {
    const result = await getHelpInsights(30);
    expect(result).toEqual({
      searches: [{ query: 'x402', searches: 3, zeroResults: 3, lastSearchedAt: '2026-09-28' }],
      feedback: [{ slug: 'llms-txt-file', helpful: 4, notHelpful: 1 }],
    });
  });

  it('runs two bounded queries, each filtered', async () => {
    await getHelpInsights(7);
    expect(selectCalls).toHaveLength(2);
    expect(selectCalls.map((c) => c.limit)).toEqual([50, 100]);
    for (const call of selectCalls) expect(call.where).toBeDefined();
  });
});
