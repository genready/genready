import { describe, it, expect, vi, beforeEach } from 'vitest';

const { state, mockDb } = vi.hoisted(() => {
  const state: { rows: unknown[]; updates: unknown[] } = { rows: [], updates: [] };
  const mockDb = {
    select: () => ({
      from: () => ({
        where: () => ({ limit: async () => state.rows }),
      }),
    }),
    update: () => ({
      set: (set: unknown) => ({
        where: async () => {
          state.updates.push(set);
        },
      }),
    }),
  };
  return { state, mockDb };
});

vi.mock('../db', () => ({ db: mockDb, pool: {} }));

import { revokeByToken } from '../services/oauth/tokens';

const CLIENT = 'https://app.example.com/client.json';

beforeEach(() => {
  state.rows = [];
  state.updates = [];
});

describe('revokeByToken', () => {
  it('revokes the grant when the token belongs to the client', async () => {
    state.rows = [{ grantId: 'g1', clientId: CLIENT }];
    await revokeByToken('rt', CLIENT);
    expect(state.updates).toHaveLength(1);
  });

  it('does nothing for an unknown token', async () => {
    await revokeByToken('nope', CLIENT);
    expect(state.updates).toHaveLength(0);
  });

  it('does not revoke when the token was issued to a different client', async () => {
    state.rows = [{ grantId: 'g1', clientId: 'https://other.example.com/c.json' }];
    await revokeByToken('rt', CLIENT);
    expect(state.updates).toHaveLength(0);
  });
});
