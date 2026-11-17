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

vi.mock('../db', () => ({
  db: { execute: vi.fn(async () => results.shift()) },
}));

import { SecurityLogger } from './securityLogger';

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
});
