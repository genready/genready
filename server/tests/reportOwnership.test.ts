import { describe, it, expect } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { reportListOwnerCondition } from '../repositories/reportOwnership';

const render = (condition: SQL | undefined) =>
  condition ? new PgDialect().sqlToQuery(condition).sql : '';

describe('reportListOwnerCondition', () => {
  it('lists nothing without an owner', () => {
    expect(reportListOwnerCondition(undefined, undefined)).toBeUndefined();
  });

  it("lists a signed-in user's own reports", () => {
    const sql = render(reportListOwnerCondition('user-a', undefined));
    expect(sql).toBe('"analysis_reports"."user_id" = $1');
  });

  // The browser session id survives logout. Matching it without the
  // ownerless check listed account A's scans to account B on the same browser.
  it("never lists another account's reports through the browser session", () => {
    const sql = render(reportListOwnerCondition('user-b', 'browser-session'));
    expect(sql).toContain('"analysis_reports"."user_id" = $1');
    expect(sql).toContain('"analysis_reports"."session_id" = $2');
    expect(sql).toContain('"analysis_reports"."user_id" is null');
    expect(sql).toMatch(/^\(.* or \(.* and .* is null\)\)$/);
  });

  it('lists only ownerless reports for an anonymous session', () => {
    const sql = render(reportListOwnerCondition(undefined, 'browser-session'));
    expect(sql).toBe(
      '("analysis_reports"."session_id" = $1 and "analysis_reports"."user_id" is null)',
    );
  });
});
