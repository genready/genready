/**
 * getStatistics read `db.execute()` as an array. The Neon driver returns a
 * result object with the rows in `.rows`, so `const [totals] = ...` threw
 * "(intermediate value) is not iterable" on every call: about 715 errors a day
 * from the alert checks, and the statistics read as all zeros.
 */
import { afterAll, describe, expect, it, vi } from 'vitest';

const results = [
  {
    rows: [
      {
        total_events: 12,
        info_count: 1,
        warning_count: 7,
        error_count: 3,
        critical_count: 1,
        avg_threat_score: 42.5,
      },
    ],
  },
  {
    rows: [
      { event_type: 'csrf_attempt', cnt: 7 },
      { event_type: 'path_traversal', cnt: 1 },
    ],
  },
  { rows: [{ ip_address: '198.51.100.7', cnt: 5 }] },
  { rows: [{ user_id: 'u1', cnt: 2 }] },
];

const executed: SQL[] = [];

vi.mock('../db', () => ({
  db: {
    execute: vi.fn(async (query: SQL) => {
      executed.push(query);
      return results.shift();
    }),
  },
}));

import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { SecurityLogger } from './securityLogger';

const dialect = new PgDialect();

/** The WHERE clauses of a query, not counting the ones inside FILTER (...). */
const whereClauses = (query: SQL): number =>
  dialect
    .sqlToQuery(query)
    .sql.replace(/FILTER \(WHERE/g, '')
    .match(/\bWHERE\b/g)?.length ?? 0;

const logger = new SecurityLogger();

afterAll(async () => {
  await logger.shutdown?.();
});

describe('security statistics', () => {
  it('reads the rows of the Neon result object', async () => {
    const stats = await logger.getStatistics(new Date(Date.now() - 5 * 60_000));
    expect(stats).toEqual({
      totalEvents: 12,
      eventsBySeverity: { info: 1, warning: 7, error: 3, critical: 1 },
      eventsByType: { csrf_attempt: 7, path_traversal: 1 },
      topIpAddresses: [{ ipAddress: '198.51.100.7', count: 5 }],
      topUsers: [{ userId: 'u1', count: 2 }],
      averageThreatScore: 42.5,
    });
  });

  /**
   * With a start date, the top IP and top user queries had two WHERE clauses
   * ("WHERE created_at >= $1 WHERE ip_address IS NOT NULL"). Postgres refused
   * them, so every call with a date failed, and the High Error Rate alert
   * read 0. The "not iterable" error above hid this until it was fixed.
   */
  it.each([
    ['with a start date', new Date(Date.now() - 5 * 60_000)],
    ['without a start date', undefined],
  ])('sends SQL with at most one WHERE clause in each query, %s', async (_label, since) => {
    executed.length = 0;
    results.push({ rows: [] }, { rows: [] }, { rows: [] }, { rows: [] });
    await logger.getStatistics(since);
    expect(executed).toHaveLength(4);
    for (const query of executed) expect(whereClauses(query)).toBeLessThanOrEqual(1);
  });

  it('filters the top IPs and top users by the start date', async () => {
    executed.length = 0;
    results.push({ rows: [] }, { rows: [] }, { rows: [] }, { rows: [] });
    const since = new Date(Date.now() - 5 * 60_000);
    await logger.getStatistics(since);
    for (const query of executed) expect(dialect.sqlToQuery(query).params).toContain(since);
  });
});
