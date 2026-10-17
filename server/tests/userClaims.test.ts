import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';

const h = vi.hoisted(() => ({ set: null as any, rows: [{ id: 'u1' }] as unknown[] }));
vi.mock('../db', () => ({
  db: {
    update: () => ({
      set: (values: unknown) => {
        h.set = values;
        return { where: () => ({ returning: async () => h.rows }) };
      },
    }),
  },
  pool: {},
}));

import {
  claimedAtOnPasswordSet,
  claimWithGoogle,
  setPasswordAndClaim,
} from '../repositories/userClaims';
import { isUnclaimed } from '../services/wpOnboarding/unclaimed';

const render = (value: any) => new PgDialect().sqlToQuery(value).sql;

beforeEach(() => {
  h.set = null;
  h.rows = [{ id: 'u1' }];
});

describe('isUnclaimed', () => {
  it('is true only for a plugin account with no claim', () => {
    expect(isUnclaimed({ createdVia: 'wordpress', claimedAt: null })).toBe(true);
    expect(isUnclaimed({ createdVia: 'wordpress', claimedAt: new Date() })).toBe(false);
    expect(isUnclaimed({ createdVia: null, claimedAt: null })).toBe(false);
    expect(isUnclaimed({})).toBe(false);
  });
});

describe('setPasswordAndClaim', () => {
  it('keeps the first claimed_at and claims only plugin accounts', () => {
    const text = render(claimedAtOnPasswordSet);
    expect(text).toMatch(/CASE WHEN "(users"\.")?created_via" = 'wordpress'/);
    expect(text).toMatch(/COALESCE\("(users"\.")?claimed_at", now\(\)\)/);
    expect(text).toMatch(/ELSE "(users"\.")?claimed_at" END/);
  });

  it('writes the password and the claim in one update', async () => {
    expect(await setPasswordAndClaim('u1', 'hash')).toBe(true);
    expect(h.set.password).toBe('hash');
    expect(h.set.claimedAt).toBe(claimedAtOnPasswordSet);
    expect(h.set.updatedAt).toBeInstanceOf(Date);
  });

  it('says false when no row changed', async () => {
    h.rows = [];
    expect(await setPasswordAndClaim('gone', 'hash')).toBe(false);
  });
});

describe('claimWithGoogle', () => {
  it('links the Google ID and sets claimed_at and avatar only when empty', async () => {
    h.rows = [{ id: 'u1', googleId: 'g-1' }];
    expect(await claimWithGoogle('u1', 'g-1', 'https://lh3.googleusercontent.com/a.png')).toEqual({
      id: 'u1',
      googleId: 'g-1',
    });
    expect(h.set.googleId).toBe('g-1');
    expect(render(h.set.claimedAt)).toMatch(/COALESCE\("(users"\.")?claimed_at", now\(\)\)/);
    expect(render(h.set.avatar)).toMatch(/COALESCE\("(users"\.")?avatar", \$1\)/);
  });

  it('says null when no row changed', async () => {
    h.rows = [];
    expect(await claimWithGoogle('gone', 'g-1', null)).toBeNull();
  });
});
