import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const h = vi.hoisted(() => ({
  inserts: [] as Array<{ table: string; values: Record<string, unknown> }>,
  failOn: null as null | { table: string; error: unknown },
  tx: null as unknown,
  generateApiKey: vi.fn(),
  adopt: vi.fn(),
}));

vi.mock('../db', async () => {
  const { getTableName } = await import('drizzle-orm');
  const ids: Record<string, string> = { users: 'user-1', domains: 'domain-1' };
  const tx = {
    insert: (table: any) => ({
      values: (values: Record<string, unknown>) => {
        const name = getTableName(table);
        const p = (async () => {
          const fail = h.failOn;
          if (fail && fail.table === name) throw fail.error;
          h.inserts.push({ table: name, values });
          return [{ id: ids[name] ?? `${name}-1` }];
        })();
        return Object.assign(p, { returning: () => p });
      },
    }),
  };
  h.tx = tx;
  return { db: { transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx) }, pool: {} };
});
vi.mock('../services/apiKeyService', () => ({ generateApiKey: h.generateApiKey }));
vi.mock('../services/wpOnboarding/anonymousScanStore', () => ({ adoptAnonymousScans: h.adopt }));

import {
  accountNameFor,
  createWordpressAccount,
  emailAccountQuery,
  keyNameFor,
  setPasswordLink,
} from '../services/wpOnboarding/accounts';
import { WORDPRESS_SCOPES } from '../services/oauth/wordpressClient';
import { queryBuilder } from './helpers/queryBuilder';

const NOW = new Date('2026-10-16T10:00:00Z');
const INPUT = {
  email: 'owner@example.com',
  host: 'example.com',
  pluginVersion: '1.0.0',
  tokenHashes: ['h1'],
};
const unique = (constraint: string) =>
  Object.assign(new Error('Failed query'), { cause: { code: '23505', constraint } });
const insertFor = (table: string) => h.inserts.find((i) => i.table === table)?.values;

beforeEach(() => {
  h.inserts.length = 0;
  h.failOn = null;
  vi.clearAllMocks();
  h.generateApiKey.mockResolvedValue({ id: 'key-1', plaintextKey: `gr_live_${'k'.repeat(40)}` });
  h.adopt.mockResolvedValue(['r2', 'r1']);
});

describe('createWordpressAccount', () => {
  it('creates a free user that the plugin made, with no password, username or Google ID', async () => {
    await createWordpressAccount(INPUT, NOW);
    expect(insertFor('users')).toEqual({
      email: 'owner@example.com',
      name: 'owner',
      role: 'user',
      plan: 'free',
      createdVia: 'wordpress',
    });
  });

  it('adds the host as a verified wordpress site', async () => {
    const result = await createWordpressAccount(INPUT, NOW);
    const domain = insertFor('domains')!;
    expect(domain).toMatchObject({
      userId: 'user-1',
      hostname: 'example.com',
      displayName: 'example.com',
      verificationStatus: 'verified',
      verificationMethod: 'wordpress',
      verifiedAt: NOW,
      lastVerificationCheck: NOW,
      connectedVia: 'wordpress',
      pluginVersion: '1.0.0',
      lastSeenAt: NOW,
    });
    expect(domain.verificationToken).toMatch(/^[a-f0-9]{48}$/);
    expect(result).toMatchObject({
      ok: true,
      domainId: 'domain-1',
      verificationToken: domain.verificationToken,
    });
  });

  it('adopts the scans of this host inside the transaction', async () => {
    const result = await createWordpressAccount(INPUT, NOW);
    expect(h.adopt).toHaveBeenCalledWith(h.tx, {
      userId: 'user-1',
      host: 'example.com',
      tokenHashes: ['h1'],
      now: NOW,
    });
    expect(result).toMatchObject({ adoptedScanIds: ['r2', 'r1'] });
  });

  it('makes the one-site key inside the transaction', async () => {
    const result = await createWordpressAccount(INPUT, NOW);
    expect(h.generateApiKey).toHaveBeenCalledWith(
      'user-1',
      'WordPress: example.com',
      WORDPRESS_SCOPES,
      'domain-1',
      h.tx,
    );
    expect(result).toMatchObject({ apiKey: `gr_live_${'k'.repeat(40)}` });
  });

  it('writes a set-password token that works for 7 days', async () => {
    const result = await createWordpressAccount(INPUT, NOW);
    const reset = insertFor('password_reset_tokens')!;
    expect(reset.userId).toBe('user-1');
    expect(reset.token).toMatch(/^[a-f0-9]{64}$/);
    expect(reset.expiresAt).toEqual(new Date('2026-10-23T10:00:00Z'));
    expect(result).toMatchObject({ resetToken: reset.token });
  });

  it('maps a duplicate email to account_exists and stops', async () => {
    h.failOn = { table: 'users', error: unique('users_email_unique') };
    expect(await createWordpressAccount(INPUT, NOW)).toEqual({
      ok: false,
      reason: 'account_exists',
    });
    expect(h.generateApiKey).not.toHaveBeenCalled();
  });

  it('maps a host verified elsewhere to verified_elsewhere', async () => {
    h.failOn = { table: 'domains', error: unique('uq_domains_verified_hostname') };
    expect(await createWordpressAccount(INPUT, NOW)).toEqual({
      ok: false,
      reason: 'verified_elsewhere',
    });
  });

  it('rethrows any other error', async () => {
    h.failOn = { table: 'domains', error: new Error('connection lost') };
    await expect(createWordpressAccount(INPUT, NOW)).rejects.toThrow('connection lost');
  });
});

describe('names and links', () => {
  it('uses the part of the email before @ as the name, at most 255 characters', () => {
    expect(accountNameFor('owner@example.com')).toBe('owner');
    expect(accountNameFor(`${'a'.repeat(300)}@example.com`)).toHaveLength(255);
  });

  it('cuts the key name to 100 characters', () => {
    expect(keyNameFor('example.com')).toBe('WordPress: example.com');
    expect(keyNameFor(`${'a'.repeat(120)}.example`)).toHaveLength(100);
  });

  it('builds the set-password link with set=1', () => {
    expect(setPasswordLink('https://genready.ai', 'abc')).toBe(
      'https://genready.ai/reset-password?token=abc&set=1',
    );
  });

  it('looks up the email without regard to letter case', async () => {
    const q = emailAccountQuery(queryBuilder(), 'Owner@Example.com').toSQL();
    expect(q.sql).toContain('lower("users"."email") = $1');
    expect(q.params[0]).toBe('owner@example.com');
  });
});

describe('createWordpressAccount in a self-hosted copy', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('makes nothing, also when sign-up is open', async () => {
    vi.stubEnv('SELF_HOSTED', '1');
    vi.stubEnv('SIGNUP_OPEN', '1');
    await expect(createWordpressAccount(INPUT, NOW)).rejects.toMatchObject({
      name: 'SignupClosedError',
    });
    expect(h.inserts).toEqual([]);
  });
});
