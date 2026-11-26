import { describe, it, expect, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';

// usageService imports db at module load — mock it so no DATABASE_URL is needed
vi.mock('../db', () => ({
  db: { select: vi.fn(), execute: vi.fn(), update: vi.fn(), insert: vi.fn() },
}));

import { billableApiCallConditions, resolveEffectivePlan } from '../services/usageService';
import { apiUsageLog } from '@shared/schemas/api';

// PgDialect builds the parameterized SQL string without needing a live DB
// connection, so we can render the real WHERE clause and inspect the exact
// operators/bound values instead of just checking column presence.
const dialect = new PgDialect();

/** Recursively collect every reference to a given drizzle column inside an SQL condition tree. */
function countColumnRefs(node: unknown, column: unknown, seen = new Set<unknown>()): number {
  if (node === column) return 1;
  if (!node || typeof node !== 'object' || seen.has(node)) return 0;
  seen.add(node);
  let total = 0;
  const anyNode = node as any;
  if (Array.isArray(anyNode)) {
    for (const child of anyNode) total += countColumnRefs(child, column, seen);
  } else if (anyNode.queryChunks) {
    total += countColumnRefs(anyNode.queryChunks, column, seen);
  }
  return total;
}

describe('resolveEffectivePlan', () => {
  it('grants the internal plan to admins regardless of their stored plan', () => {
    expect(resolveEffectivePlan('free', 'admin')).toBe('internal');
    expect(resolveEffectivePlan(undefined, 'admin')).toBe('internal');
  });

  it('returns the stored plan for non-admins', () => {
    expect(resolveEffectivePlan('pro', 'member')).toBe('pro');
    expect(resolveEffectivePlan('agency', undefined)).toBe('agency');
  });

  it('defaults non-admins with no stored plan to free', () => {
    expect(resolveEffectivePlan(null, 'member')).toBe('free');
    expect(resolveEffectivePlan(undefined, undefined)).toBe('free');
  });
});

describe('billableApiCallConditions', () => {
  it('filters on status_code so failed/rejected calls are not billed', () => {
    const cond = billableApiCallConditions(
      'user-1',
      new Date('2026-07-01'),
      new Date('2026-08-01'),
    );
    // gte(statusCode, 200) + lt(statusCode, 300) → the column appears at least twice
    expect(countColumnRefs(cond, apiUsageLog.statusCode)).toBeGreaterThanOrEqual(2);
  });

  it('still filters on user, endpoint, and period', () => {
    const cond = billableApiCallConditions(
      'user-1',
      new Date('2026-07-01'),
      new Date('2026-08-01'),
    );
    expect(countColumnRefs(cond, apiUsageLog.userId)).toBeGreaterThanOrEqual(1);
    expect(countColumnRefs(cond, apiUsageLog.endpoint)).toBeGreaterThanOrEqual(1);
    expect(countColumnRefs(cond, apiUsageLog.createdAt)).toBeGreaterThanOrEqual(2);
  });

  it('renders the exact 2xx bounds — [200, 300) via >= and < — not <= on the upper bound', () => {
    const cond = billableApiCallConditions(
      'user-1',
      new Date('2026-07-01'),
      new Date('2026-08-01'),
    );
    if (!cond) throw new Error('billableApiCallConditions returned no condition');
    const { sql: renderedSql, params } = dialect.sqlToQuery(cond);

    // The rendered SQL must reference the actual DB column name.
    expect(renderedSql).toContain('status_code');

    // Isolate the status_code comparisons so we assert on their operators
    // specifically, not just anywhere else in the WHERE clause.
    const statusCodeClauses = renderedSql
      .split(/\s+and\s+/i)
      .filter((clause) => clause.includes('status_code'));
    expect(statusCodeClauses).toHaveLength(2);
    expect(statusCodeClauses.some((clause) => clause.includes('>='))).toBe(true);
    expect(statusCodeClauses.some((clause) => /<(?!=)/.test(clause))).toBe(true);
    // A lt→lte regression on the upper bound would introduce this operator.
    expect(statusCodeClauses.some((clause) => clause.includes('<='))).toBe(false);

    // The bound literals themselves — a 200→201 or 300→301 off-by-one must fail here.
    expect(params).toContain(200);
    expect(params).toContain(300);
    expect(params).not.toContain(201);
    expect(params).not.toContain(301);
  });
});
