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

  it('keeps a one-site credential to its own host, with or without www, port or path', () => {
    const [q] = render(reportListFilters({ hostname: 'example.com' }));
    expect(q.sql).toBe('"analysis_reports"."url" ~* $1');
    const pattern = new RegExp(q.params[0] as string, 'i');
    for (const url of [
      'https://example.com',
      'http://example.com/',
      'https://www.example.com/a?b=1',
      'https://example.com:8443/x',
      'https://EXAMPLE.com#top',
    ]) {
      expect(pattern.test(url), url).toBe(true);
    }
  });

  it('does not let a look-alike host through the host filter', () => {
    const [q] = render(reportListFilters({ hostname: 'example.com' }));
    const pattern = new RegExp(q.params[0] as string, 'i');
    for (const url of [
      'https://other.com/',
      'https://shop.example.com/',
      'https://example.com.evil.com/',
      'https://notexample.com/',
      'https://exampleXcom/',
      'https://other.com/?u=https://example.com/',
      'https://example.com@evil.com/',
      'ftp://example.com/',
    ]) {
      expect(pattern.test(url), url).toBe(false);
    }
  });

  it('combines filters', () => {
    expect(
      reportListFilters({ status: 'failed', urlContains: 'x', since: new Date() }),
    ).toHaveLength(3);
  });
});
