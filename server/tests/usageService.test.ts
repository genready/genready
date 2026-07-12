import { describe, it, expect, vi } from 'vitest';

// usageService imports db at module load — mock it so no DATABASE_URL is needed
vi.mock('../db', () => ({
  db: { select: vi.fn(), execute: vi.fn(), update: vi.fn(), insert: vi.fn() },
}));

import { billableApiCallConditions } from '../services/usageService';
import { apiUsageLog } from '@shared/schemas/api';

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

describe('billableApiCallConditions', () => {
  it('filters on status_code so failed/rejected calls are not billed', () => {
    const cond = billableApiCallConditions('user-1', new Date('2026-07-01'), new Date('2026-08-01'));
    // gte(statusCode, 200) + lt(statusCode, 300) → the column appears at least twice
    expect(countColumnRefs(cond, apiUsageLog.statusCode)).toBeGreaterThanOrEqual(2);
  });

  it('still filters on user, endpoint, and period', () => {
    const cond = billableApiCallConditions('user-1', new Date('2026-07-01'), new Date('2026-08-01'));
    expect(countColumnRefs(cond, apiUsageLog.userId)).toBeGreaterThanOrEqual(1);
    expect(countColumnRefs(cond, apiUsageLog.endpoint)).toBeGreaterThanOrEqual(1);
    expect(countColumnRefs(cond, apiUsageLog.createdAt)).toBeGreaterThanOrEqual(2);
  });
});
