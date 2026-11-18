import { describe, it, expect, vi } from 'vitest';
import { PgDialect, QueryBuilder } from 'drizzle-orm/pg-core';
import {
  estimateStartSeconds,
  nextQueuedReport,
  aheadInQueue,
  staleQueued,
  MAX_QUEUED_MINUTES,
} from './queuePlace';
import { PRIORITY_QUEUE_PLANS } from '@shared/plans';

// A query builder with no connection: the queries render to SQL text.
vi.mock('../../db', async () => {
  const { QueryBuilder: QB } = await import('drizzle-orm/pg-core');
  return { db: new QB() };
});

const dialect = new PgDialect();
const render = (fragment: Parameters<PgDialect['sqlToQuery']>[0]) => dialect.sqlToQuery(fragment);

describe('estimated wait before a queued scan starts', () => {
  it('frees a place every typical scan time divided by the scans that run at once', () => {
    // 3 scans at once, 18 s each: a place frees about every 6 s.
    expect(estimateStartSeconds(1, 3, 18)).toBe(6);
    expect(estimateStartSeconds(4, 3, 18)).toBe(24);
  });

  it('never says 0 seconds: the scan has not started yet', () => {
    expect(estimateStartSeconds(1, 3, 1)).toBe(1);
  });

  it('treats a capacity below 1 as 1', () => {
    expect(estimateStartSeconds(2, 0, 10)).toBe(20);
  });
});

describe('queue order', () => {
  it('starts priority scans first, then the oldest scan', () => {
    const { sql, params } = (
      nextQueuedReport() as unknown as { toSQL(): { sql: string; params: unknown[] } }
    ).toSQL();
    expect(sql).toContain('left join "users" on "users"."id" = "analysis_reports"."user_id"');
    expect(sql).toMatch(
      /order by \(CASE WHEN "users"\."plan" in \([^)]*\) THEN 1 ELSE 0 END\) desc, "analysis_reports"\."created_at"/,
    );
    expect(params).toEqual(expect.arrayContaining(['queued', ...PRIORITY_QUEUE_PLANS]));
  });

  it('counts a free scan behind every priority scan and older free scans', () => {
    const createdAt = new Date('2026-11-18T19:00:00Z');
    const { sql, params } = render(aheadInQueue({ priority: false, createdAt }));
    expect(sql).toMatch(/\(CASE WHEN .* END\) > \$\d/);
    expect(sql).toContain('"analysis_reports"."created_at" < $');
    expect(params).toContain(0);
    expect(params).toContain(createdAt.toISOString());
  });

  it('counts a priority scan behind older priority scans only', () => {
    const { params } = render(aheadInQueue({ priority: true, createdAt: new Date() }));
    expect(params).toContain(1);
    expect(params).not.toContain(0);
  });

  it('fails queued scans older than the limit', () => {
    const { sql, params } = render(staleQueued);
    expect(sql).toContain('"analysis_reports"."status" = $1');
    expect(sql).toContain('make_interval(mins => $2)');
    expect(params).toEqual(['queued', MAX_QUEUED_MINUTES]);
  });
});
