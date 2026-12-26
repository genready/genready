import { describe, it, expect, vi, beforeEach } from 'vitest';

const { state } = vi.hoisted(() => ({
  state: {
    rows: [] as unknown[],
    sets: [] as Record<string, unknown>[],
  },
}));

vi.mock('../db', () => {
  const tx = {
    insert: () => ({ values: () => ({ onConflictDoUpdate: async () => undefined }) }),
    update: () => ({
      set: (values: Record<string, unknown>) => {
        state.sets.push(values);
        return { where: async () => undefined };
      },
    }),
  };
  return {
    db: {
      select: () => ({ from: () => ({ where: async () => state.rows }) }),
      transaction: async (fn: (t: typeof tx) => Promise<void>) => fn(tx),
    },
    pool: {},
  };
});

import { recordScan } from '../services/findings/store';
import { projectChecklist } from '../services/findings/project';
import { normalizeTarget, targetKey } from '../services/findings/fingerprint';
import type { FindingRow } from '@shared/schemas/findings';

const PAGE = 'https://example.com/pricing';
const OWNER = 'origin:https://example.com';

const [observed] = projectChecklist(
  [
    {
      severity: 'critical',
      category: 'crawlability',
      metric: 'AI Access Rules',
      problem: 'GPTBot is blocked.',
      fix: 'Allow AI crawlers.',
    },
  ],
  { url: PAGE, scope: 'full' },
);

function storedRow(overrides: Partial<FindingRow> = {}): FindingRow {
  return {
    id: '11111111-1111-1111-1111-111111111111',
    userId: 'user-1',
    ownerKey: OWNER,
    fingerprint: observed.fingerprint,
    targetKey: targetKey(normalizeTarget(PAGE)),
    ruleId: observed.ruleId,
    metric: observed.metric,
    category: observed.category,
    severity: 'medium',
    status: 'verified',
    reason: null,
    ignoredUntil: null,
    scopeLevel: 'page',
    primaryUrl: PAGE,
    firstSeenAt: new Date('2026-09-01T00:00:00.000Z'),
    lastSeenAt: new Date('2026-09-21T00:00:00.000Z'),
    lastVerifiedAt: new Date('2026-09-20T00:00:00.000Z'),
    lastSeenReportId: null,
    updatedByApiKeyId: null,
    updatedAt: new Date('2026-09-21T00:00:00.000Z'),
    ...overrides,
  } as FindingRow;
}

describe('recordScan', () => {
  beforeEach(() => {
    state.rows = [];
    state.sets = [];
  });

  it('stores the severity a regression was seen at, not the one it was first seen at', async () => {
    state.rows = [storedRow()];

    const result = await recordScan({
      userId: 'user-1',
      ownerKey: OWNER,
      target: normalizeTarget(PAGE),
      observed: [observed],
      scope: 'full',
    });

    expect(result.regressed.map((f) => f.fingerprint)).toEqual([observed.fingerprint]);
    expect(state.sets).toContainEqual({ severity: 'critical' });
  });

  // The portal and the client report list the stored severity of an open finding.
  it('stores the severity of the last scan when nothing regressed', async () => {
    state.rows = [storedRow({ status: 'open' })];
    const scan = () =>
      recordScan({
        userId: 'user-1',
        ownerKey: OWNER,
        target: normalizeTarget(PAGE),
        observed: [observed],
        scope: 'full',
      });

    await scan();
    expect(state.sets).toContainEqual({ severity: 'critical' });

    state.rows = [storedRow({ status: 'open', severity: 'critical' })];
    state.sets = [];
    await scan();
    expect(state.sets.some((s) => 'severity' in s)).toBe(false);
  });
});
