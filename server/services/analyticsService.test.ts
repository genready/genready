import { describe, it, expect, vi, beforeEach } from 'vitest';

// getHelpInsights runs two grouped queries over app_events. The database is
// mocked as a chainable builder; what matters here is that each query is
// filtered and bounded, and that the rows come back unchanged in the shape the
// admin card reads.

const { selectCalls, insertedValues } = vi.hoisted(() => ({
  selectCalls: [] as { where?: unknown; limit?: number; rows: unknown[] }[],
  insertedValues: [] as Record<string, unknown>[],
}));

const { internalUserIds } = vi.hoisted(() => ({ internalUserIds: vi.fn() }));
vi.mock('./internalAccounts', () => ({ internalUserIds }));

vi.mock('../db', () => {
  const results = [
    [
      { query: 'x402', searches: 3, zeroResults: 3, lastSearchedAt: '2026-09-28' },
      { query: 'robots', searches: 5, zeroResults: 0, lastSearchedAt: '2026-09-28' },
    ],
    [{ query: 'robots', clicks: 2 }],
    [{ slug: 'llms-txt-file', helpful: 4, notHelpful: 1 }],
  ];
  return {
    pool: {},
    db: {
      insert: () => ({
        values: (v: Record<string, unknown>) => {
          insertedValues.push(v);
          return Promise.resolve();
        },
      }),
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

import {
  getHelpInsights,
  resetEventsSentOnce,
  trackEvent,
  trackEventOnce,
} from './analyticsService';

beforeEach(() => {
  selectCalls.length = 0;
  insertedValues.length = 0;
  internalUserIds.mockReset().mockResolvedValue(['team-1']);
});

describe('the label of an event', () => {
  const PLAYWRIGHT =
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.8078.4 Safari/537.36';

  it('comes from the user agent, and an event without an account makes no lookup', async () => {
    await trackEvent({ eventType: 'page_view', userAgent: PLAYWRIGHT });
    expect(insertedValues[0].traffic).toBe('bot');
    expect(internalUserIds).not.toHaveBeenCalled();
  });

  it('is internal for an account of the team, person for another account', async () => {
    await trackEvent({ eventType: 'page_view', userId: 'team-1' });
    await trackEvent({ eventType: 'page_view', userId: 'customer-1' });
    expect(insertedValues.map((v) => v.traffic)).toEqual(['internal', 'person']);
  });

  it('uses the signals of the request and does not store them', async () => {
    await trackEvent({ eventType: 'page_view', signals: { internalBrowser: true } });
    expect(insertedValues[0].traffic).toBe('internal');
    expect(insertedValues[0]).not.toHaveProperty('signals');
  });
});

// No cookie banner means analytics must not identify a device. trackEvent is
// the only writer of app_events, so the rule is enforced here.
describe('trackEvent', () => {
  it('stores a truncated IP and a daily visitor hash, never the raw IP', async () => {
    await trackEvent({
      userId: 'u1',
      eventType: 'page_view',
      eventData: { path: '/help' },
      ipAddress: '203.0.113.77',
      userAgent: 'Firefox',
    });

    const [row] = insertedValues;
    expect(row.ipAddress).toBe('203.0.113.0');
    expect(row.sessionId).toMatch(/^[0-9a-f]{32}$/);
    expect(JSON.stringify(row)).not.toContain('203.0.113.77');
    expect(row).toMatchObject({ userId: 'u1', eventType: 'page_view', userAgent: 'Firefox' });
  });

  it('stores no visitor code when there is no IP', async () => {
    await trackEvent({ eventType: 'page_view' });
    expect(insertedValues[0]).toMatchObject({ sessionId: null, ipAddress: null });
  });

  // The column has 500 characters. A longer value would lose the whole event.
  it('cuts a very long user agent', async () => {
    await trackEvent({ eventType: 'page_view', userAgent: `Agent/${'x'.repeat(600)}` });
    expect(insertedValues.at(-1)?.userAgent).toHaveLength(500);
  });

  it("does not count loopback traffic ('unknown' IP) as a visitor", async () => {
    await trackEvent({ eventType: 'api_request', ipAddress: 'unknown', userAgent: 'node' });
    expect(insertedValues[0]).toMatchObject({ sessionId: null, ipAddress: null });
  });
});

describe('getHelpInsights', () => {
  it('returns searches with their click counts, and feedback', async () => {
    const result = await getHelpInsights(30);
    expect(result).toEqual({
      searches: [
        { query: 'x402', searches: 3, zeroResults: 3, clicks: 0, lastSearchedAt: '2026-09-28' },
        { query: 'robots', searches: 5, zeroResults: 0, clicks: 2, lastSearchedAt: '2026-09-28' },
      ],
      feedback: [{ slug: 'llms-txt-file', helpful: 4, notHelpful: 1 }],
    });
  });

  it('runs three bounded queries, each filtered', async () => {
    await getHelpInsights(7);
    expect(selectCalls).toHaveLength(3);
    expect(selectCalls.map((c) => c.limit)).toEqual([200, 1000, 100]);
    for (const call of selectCalls) expect(call.where).toBeDefined();
  });
});

describe('trackEventOnce', () => {
  const event = { userId: 'u1', eventType: 'ai_snapshot_seen' as const };
  beforeEach(() => {
    resetEventsSentOnce();
    // Skips the canned results, so the lookup finds no event.
    for (let i = 0; i < 3; i++) selectCalls.push({ rows: [] });
  });

  it('looks in the stored events once, then stores one event per user and type', async () => {
    await Promise.all([trackEventOnce(event), trackEventOnce(event)]);
    await trackEventOnce(event);
    expect(selectCalls).toHaveLength(4);
    expect(insertedValues.map((v) => v.userId)).toEqual(['u1']);
    await trackEventOnce({ ...event, userId: 'u2' });
    expect(insertedValues.map((v) => v.userId)).toEqual(['u1', 'u2']);
  });

  it('stores nothing when an earlier process stored the event', async () => {
    selectCalls.length = 0; // The first canned result has rows.
    await trackEventOnce(event);
    expect(insertedValues).toEqual([]);
  });
});
