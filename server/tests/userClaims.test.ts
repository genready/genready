import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';

const h = vi.hoisted(() => ({
  set: null as any,
  where: null as any,
  rows: [{ id: 'u1' }] as unknown[],
}));
vi.mock('../db', () => ({
  db: {
    update: () => ({
      set: (values: unknown) => {
        h.set = values;
        return {
          where: (condition: unknown) => {
            h.where = condition;
            return { returning: async () => h.rows };
          },
        };
      },
    }),
    select: () => ({
      from: () => ({
        where: (condition: unknown) => {
          h.where = condition;
          return { limit: async () => h.rows };
        },
      }),
    }),
  },
  pool: {},
}));

import {
  claimedAtOnPasswordSet,
  claimWithGoogle,
  findUnclaimedByEmail,
  findUserByEmailAnyCase,
  setPasswordAndClaim,
} from '../repositories/userClaims';
import { isUnclaimed } from '../services/wpOnboarding/unclaimed';

const render = (value: any) => new PgDialect().sqlToQuery(value).sql;
const renderQuery = (value: any) => new PgDialect().sqlToQuery(value);

beforeEach(() => {
  h.set = null;
  h.where = null;
  h.rows = [{ id: 'u1' }];
});

afterEach(() => vi.unstubAllEnvs());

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

  it('in a self-hosted copy removes the Google account in the same update', async () => {
    vi.stubEnv('SELF_HOSTED', '1');
    await setPasswordAndClaim('u1', 'hash');
    expect(h.set).toMatchObject({ password: 'hash', googleId: null });
  });

  it('in the cloud leaves the Google account alone', async () => {
    vi.stubEnv('SELF_HOSTED', '0');
    await setPasswordAndClaim('u1', 'hash');
    expect(Object.keys(h.set).sort()).toEqual(['claimedAt', 'password', 'updatedAt']);
  });

  it('updates only the row of that user', async () => {
    await setPasswordAndClaim('u1', 'hash');
    const where = renderQuery(h.where);
    expect(where.sql).toMatch(/^"(users"\.")?id" = \$1$/);
    expect(where.params).toEqual(['u1']);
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

  it('updates only the row of that user, and only when it has no Google ID', async () => {
    await claimWithGoogle('u1', 'g-1', null);
    const where = renderQuery(h.where);
    expect(where.sql).toMatch(/"(users"\.")?id" = \$1/);
    expect(where.sql).toMatch(/"(users"\.")?google_id" is null/);
    expect(where.params).toEqual(['u1']);
  });

  it('says null when no row changed', async () => {
    h.rows = [];
    expect(await claimWithGoogle('gone', 'g-1', null)).toBeNull();
  });
});

describe('findUnclaimedByEmail', () => {
  it('matches the email in any letter case, and only unclaimed plugin accounts', async () => {
    h.rows = [{ id: 'u-wp' }];
    expect(await findUnclaimedByEmail('Owner@Example.com')).toEqual({ id: 'u-wp' });
    const where = renderQuery(h.where);
    expect(where.sql).toMatch(/lower\("(users"\.")?email"\) = \$1/);
    expect(where.sql).toMatch(/"(users"\.")?created_via" = \$2/);
    expect(where.sql).toMatch(/"(users"\.")?claimed_at" is null/);
    expect(where.params).toEqual(['owner@example.com', 'wordpress']);
  });

  it('says undefined when no account matches', async () => {
    h.rows = [];
    expect(await findUnclaimedByEmail('nobody@example.com')).toBeUndefined();
  });
});

describe('findUserByEmailAnyCase', () => {
  it('matches the email in lower case, for any account', async () => {
    h.rows = [{ id: 'u1' }];
    expect(await findUserByEmailAnyCase('Owner@Example.com')).toEqual({ id: 'u1' });
    const where = renderQuery(h.where);
    expect(where.sql).toMatch(/^lower\("(users"\.")?email"\) = \$1$/);
    expect(where.params).toEqual(['owner@example.com']);
  });
});
