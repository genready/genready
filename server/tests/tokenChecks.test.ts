import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createHash } from 'node:crypto';

/**
 * The checks that decide whether a bearer token or an API key still works.
 * Every route test mocks these functions, so before this file a broken check
 * (an ignored audience, a revoked token let through) kept the suite green.
 * The database is replaced; the checks themselves run.
 */
const { state, mockDb } = vi.hoisted(() => {
  const state = {
    selectRows: [] as unknown[],
    returningRows: [] as unknown[],
    updates: [] as { set: Record<string, unknown> }[],
    revokedGrants: [] as string[],
  };
  const chain = (result: () => unknown) => {
    const promise = () => Promise.resolve(result());
    const c: Record<string, unknown> = {};
    for (const k of ['where', 'limit']) c[k] = () => c;
    c.then = (ok: (v: unknown) => unknown, err: (e: unknown) => unknown) => promise().then(ok, err);
    return c;
  };
  const isRevokedGrants = (table: object) =>
    (table as Record<symbol, string>)[Symbol.for('drizzle:Name')] === 'oauth_revoked_grants';
  const mockDb = {
    select: () => ({
      from: (table: object) =>
        isRevokedGrants(table)
          ? chain(() => state.revokedGrants.map((grantId) => ({ grantId })))
          : chain(() => state.selectRows),
    }),
    insert: () => ({
      values: (rows: { grantId: string }[]) => ({
        onConflictDoNothing: () => ({
          returning: async () => {
            state.revokedGrants.push(...rows.map((r) => r.grantId));
            return rows;
          },
        }),
      }),
    }),
    update: () => ({
      set: (set: Record<string, unknown>) => {
        state.updates.push({ set });
        const done = Promise.resolve(undefined);
        return {
          where: () => ({
            returning: async () => state.returningRows,
            then: done.then.bind(done),
            catch: done.catch.bind(done),
          }),
        };
      },
    }),
  };
  return { state, mockDb };
});

vi.mock('../db', () => ({ db: mockDb, pool: {} }));

import { validateAccessToken, consumeRefreshToken } from '../services/oauth/tokens';
import { validateApiKey } from '../services/apiKeyService';

const AUDIENCE = 'https://genready.ai/mcp';
const HOUR = 60 * 60 * 1000;
const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

function tokenRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 't1',
    grantId: 'g1',
    kind: 'access',
    audience: AUDIENCE,
    scopes: ['analyze'],
    revokedAt: null,
    expiresAt: new Date(Date.now() + HOUR),
    ...overrides,
  };
}

/** Did this call revoke tokens (set revokedAt)? */
const revoked = () => state.updates.some((u) => u.set.revokedAt instanceof Date);

beforeEach(() => {
  state.selectRows = [];
  state.returningRows = [];
  state.updates = [];
  state.revokedGrants = [];
});

describe('validateAccessToken', () => {
  it('accepts a live token for this server', async () => {
    state.selectRows = [tokenRow()];
    expect(await validateAccessToken('tok', AUDIENCE)).toMatchObject({
      ok: true,
      scopes: ['analyze'],
    });
  });

  it.each([
    ['another audience', { audience: 'https://other.example/mcp' }, 'wrong_audience'],
    ['no audience (issued before binding)', { audience: null }, 'wrong_audience'],
    ['a revoked token', { revokedAt: new Date() }, 'revoked'],
    ['an expired token', { expiresAt: new Date(Date.now() - 1) }, 'expired'],
  ])('refuses %s', async (_label, overrides, reason) => {
    state.selectRows = [tokenRow(overrides)];
    expect(await validateAccessToken('tok', AUDIENCE)).toEqual({ ok: false, reason });
  });

  it('refuses a token it does not know', async () => {
    expect(await validateAccessToken('tok', AUDIENCE)).toEqual({ ok: false, reason: 'unknown' });
  });

  it('refuses a live token row of a revoked grant', async () => {
    state.selectRows = [tokenRow()];
    state.revokedGrants = ['g1'];
    expect(await validateAccessToken('tok', AUDIENCE)).toEqual({ ok: false, reason: 'revoked' });
  });
});

describe('consumeRefreshToken', () => {
  it('uses a live refresh token once', async () => {
    const row = tokenRow({ kind: 'refresh' });
    state.selectRows = [row];
    state.returningRows = [{ id: row.id }];
    expect(await consumeRefreshToken('ref')).toEqual({ ok: true, row });
  });

  // A used refresh token that comes back is a stolen token or a broken
  // client. Either way every token of the grant must stop working.
  it('revokes the whole grant when a used refresh token comes back', async () => {
    state.selectRows = [tokenRow({ kind: 'refresh', revokedAt: new Date() })];
    expect(await consumeRefreshToken('ref')).toEqual({ ok: false, reason: 'revoked' });
    expect(revoked()).toBe(true);
    expect(state.revokedGrants).toEqual(['g1']);
  });

  it('refuses a live refresh token row of a revoked grant', async () => {
    state.selectRows = [tokenRow({ kind: 'refresh' })];
    state.revokedGrants = ['g1'];
    expect(await consumeRefreshToken('ref')).toEqual({ ok: false, reason: 'revoked' });
    expect(revoked()).toBe(false);
  });

  it('revokes the grant when another call used the token first', async () => {
    state.selectRows = [tokenRow({ kind: 'refresh' })];
    state.returningRows = [];
    expect(await consumeRefreshToken('ref')).toEqual({ ok: false, reason: 'revoked' });
    expect(state.updates.filter((u) => u.set.revokedAt instanceof Date)).toHaveLength(2);
  });

  it('refuses an expired refresh token', async () => {
    state.selectRows = [tokenRow({ kind: 'refresh', expiresAt: new Date(Date.now() - 1) })];
    expect(await consumeRefreshToken('ref')).toEqual({ ok: false, reason: 'expired' });
  });
});

describe('validateApiKey', () => {
  // Each test uses its own key: validateApiKey caches a valid key for a while.
  const keyRow = (key: string, overrides: Record<string, unknown> = {}) => ({
    id: `id-${key}`,
    userId: 'u1',
    keyHash: sha256(key),
    scopes: ['analyze'],
    revokedAt: null,
    expiresAt: null,
    ...overrides,
  });

  it('accepts a live key', async () => {
    state.selectRows = [keyRow('gr_live_ok')];
    expect(await validateApiKey('gr_live_ok')).toMatchObject({ id: 'id-gr_live_ok', userId: 'u1' });
  });

  it('refuses a revoked key', async () => {
    state.selectRows = [keyRow('gr_live_revoked', { revokedAt: new Date() })];
    expect(await validateApiKey('gr_live_revoked')).toBeNull();
  });

  it('refuses an expired key', async () => {
    state.selectRows = [keyRow('gr_live_expired', { expiresAt: new Date(Date.now() - 1) })];
    expect(await validateApiKey('gr_live_expired')).toBeNull();
  });

  it('refuses a key without the live prefix before any lookup', async () => {
    state.selectRows = [keyRow('sk_other')];
    expect(await validateApiKey('sk_other')).toBeNull();
  });
});
