import { describe, it, expect, vi, beforeEach } from 'vitest';

// An in-memory domains table that enforces uq_domains_user_hostname the way
// Postgres does: a second live row for the same (user, hostname) is a unique
// violation, unless the insert says ON CONFLICT DO NOTHING for that index.
const h = vi.hoisted(() => {
  const state = {
    rows: [] as Array<Record<string, unknown>>,
    conflictTargets: [] as unknown[],
  };
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

  const db = {
    select: vi.fn(() => ({
      from: () => ({
        where: () => {
          const read = async () => {
            await tick();
            return state.rows.map((r) => ({ ...r }));
          };
          const p = read();
          return Object.assign(p, { limit: () => p });
        },
      }),
    })),
    insert: vi.fn(() => ({
      values: (v: Record<string, unknown>) => {
        let doNothing = false;
        const run = async () => {
          await tick();
          const clash = state.rows.some(
            (r) => r.userId === v.userId && r.hostname === v.hostname && !r.archivedAt,
          );
          if (clash) {
            if (doNothing) return [];
            throw Object.assign(new Error('duplicate key value violates unique constraint'), {
              code: '23505',
            });
          }
          const row = { id: `d${state.rows.length + 1}`, archivedAt: null, ...v };
          state.rows.push(row);
          return [{ ...row }];
        };
        const builder = {
          onConflictDoNothing: (config: unknown) => {
            doNothing = true;
            state.conflictTargets.push(config);
            return builder;
          },
          returning: () => run(),
        };
        return builder;
      },
    })),
    update: vi.fn(() => ({
      set: () => ({ where: () => Promise.resolve() }),
    })),
  };
  return { state, db };
});

vi.mock('../db', () => ({ db: h.db }));

import { ensureDomainForUser } from '../services/domainService';

beforeEach(() => {
  h.state.rows = [];
  h.state.conflictTargets = [];
  vi.clearAllMocks();
});

describe('ensureDomainForUser under a race', () => {
  it('adds one row when two connects for the same new site run at once', async () => {
    const input = { userId: 'u1', plan: 'pro', trialEndsAt: null, hostname: 'race.example' };
    const results = await Promise.all([ensureDomainForUser(input), ensureDomainForUser(input)]);

    expect(h.state.rows).toHaveLength(1);
    expect(results.every((r) => r.ok)).toBe(true);
    const created = results.map((r) => (r.ok ? r.created : null));
    expect(created.filter((c) => c === true)).toHaveLength(1);
    expect(created.filter((c) => c === false)).toHaveLength(1);
    const ids = results.map((r) => (r.ok ? r.domain.id : null));
    expect(ids[0]).toBe(ids[1]);
    expect(h.state.conflictTargets.length).toBeGreaterThan(0);
  });
});
