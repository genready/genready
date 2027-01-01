import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';

const h = vi.hoisted(() => ({ where: vi.fn() }));
vi.mock('../db', () => ({
  pool: {},
  db: { select: () => ({ from: () => ({ where: h.where }) }) },
}));

import { internalSites, internalUserIds, resetInternalAccounts } from './internalAccounts';

const query = () => new PgDialect().sqlToQuery(h.where.mock.calls[0][0] as SQL);

beforeEach(() => {
  resetInternalAccounts();
  h.where.mockReset().mockResolvedValue([{ id: 'u1' }, { id: 'u2' }]);
  vi.stubEnv('INTERNAL_ACCOUNTS', '');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('internalUserIds', () => {
  it('asks for admins and the plan "internal" when the setting is empty', async () => {
    expect(await internalUserIds()).toEqual(['u1', 'u2']);
    expect(query().params).toEqual(['admin', 'internal']);
  });

  it('adds the addresses and the exact domains of the setting, without case', async () => {
    vi.stubEnv('INTERNAL_ACCOUNTS', ' A@x.test, @Own.test ,, ');
    await internalUserIds();
    const { sql, params } = query();
    expect(params).toEqual(['admin', 'internal', 'a@x.test', 'a@x.test', 'own.test']);
    // `a+test@x.test` is the same mailbox.
    expect(sql).toMatch(
      /regexp_replace\(lower\("users"\."email"\), '\[\+\]\[\^@\]\*@', '@'\) in \(\$4\)/,
    );
    // The domain is compared as a whole, so @notown.test does not match.
    expect(sql).toMatch(/split_part\(lower\("users"\."email"\), '@', 2\) in \(\$5\)/);
  });

  // The admin of a copy is the person who scans.
  it('does not count the admin of a self-hosted copy as internal', async () => {
    vi.stubEnv('SELF_HOSTED', '1');
    vi.stubEnv('INTERNAL_ACCOUNTS', 'a@x.test');
    await internalUserIds();
    expect(query().params).toEqual(['internal', 'a@x.test', 'a@x.test']);
  });

  it('keeps the answer for 5 minutes', async () => {
    vi.useFakeTimers();
    await internalUserIds();
    vi.advanceTimersByTime(4 * 60_000);
    await internalUserIds();
    expect(h.where).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(2 * 60_000);
    await internalUserIds();
    expect(h.where).toHaveBeenCalledTimes(2);
  });

  it('makes one query for calls at the same time', async () => {
    await Promise.all([internalUserIds(), internalUserIds(), internalUserIds()]);
    expect(h.where).toHaveBeenCalledTimes(1);
  });

  it('gives an empty list and logs when the query fails, and does not keep the failure', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    h.where.mockRejectedValueOnce(new Error('params: a@x.test'));
    expect(await internalUserIds()).toEqual([]);
    expect(log).toHaveBeenCalledTimes(1);
    // The message of a database error has the addresses of the setting.
    expect(log.mock.calls.flat().join(' ')).not.toContain('a@x.test');
    expect(await internalUserIds()).toEqual(['u1', 'u2']);
  });
});

describe('internalSites', () => {
  it('has the domains of the setting, but not the site of GenReady', () => {
    vi.stubEnv('INTERNAL_ACCOUNTS', 'a@x.test, @Own.test, @genready.ai');
    expect(internalSites()).toEqual(['own.test']);
  });
});
