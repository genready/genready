import { describe, it, expect } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { reportListFilters } from '../repositories/reportListFilters';

const render = (conditions: SQL[]) => conditions.map((c) => new PgDialect().sqlToQuery(c));

// GET /api/v1/reports validated ?status=, ?since= and ?url= and then dropped
// them, so every filter returned every report.
describe('reportListFilters', () => {
  it('adds nothing when no filter is given', () => {
    expect(reportListFilters({})).toEqual([]);
  });

  it('filters by status, reading the API word "completed" as the stored "complete"', () => {
    const [q] = render(reportListFilters({ status: 'completed' }));
    expect(q.sql).toBe('"analysis_reports"."status" = $1');
    expect(q.params).toEqual(['complete']);
  });

  it('filters by creation time', () => {
    const since = new Date('2026-10-01T00:00:00Z');
    const [q] = render(reportListFilters({ since }));
    expect(q.sql).toBe('"analysis_reports"."created_at" >= $1');
  });

  it('matches part of the URL, with LIKE wildcards in the input taken literally', () => {
    const [q] = render(reportListFilters({ urlContains: 'Robots_exclusion%' }));
    expect(q.sql).toBe('"analysis_reports"."url" ilike $1');
    expect(q.params).toEqual(['%Robots\\_exclusion\\%%']);
  });

  it('combines filters', () => {
    expect(
      reportListFilters({ status: 'failed', urlContains: 'x', since: new Date() }),
    ).toHaveLength(3);
  });
});
