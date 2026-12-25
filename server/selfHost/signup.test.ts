import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { admitSignup } from './signup';

afterEach(() => vi.unstubAllEnvs());

const dialect = new PgDialect();
function fakeClient(hasAccount: boolean) {
  const statements: string[] = [];
  const execute = async (query: SQL) => {
    statements.push(dialect.sqlToQuery(query).sql);
    return { rows: [{ found: hasAccount }] };
  };
  return { statements, client: { execute } as never };
}

describe('admitSignup', () => {
  it.each([
    [false, undefined, 'first'],
    [false, '1', 'first'],
    [true, undefined, 'closed'],
    [true, '0', 'closed'],
    [true, 'true', 'closed'],
    [true, '1', 'open'],
  ])('with an account: %s, SIGNUP_OPEN=%j gives %s', async (hasAccount, open, expected) => {
    vi.stubEnv('SIGNUP_OPEN', open);
    const { client } = fakeClient(hasAccount);
    expect(await admitSignup(client)).toBe(expected);
  });

  it('takes the lock before it looks for an account', async () => {
    const { client, statements } = fakeClient(false);
    await admitSignup(client);
    expect(statements[0]).toContain('pg_advisory_xact_lock');
    expect(statements[1]).toContain('EXISTS');
    expect(statements).toHaveLength(2);
  });
});

describe('the code that makes users', () => {
  // A new path must use storage.createUser, or refuse in a self-hosted copy.
  it('is only in the places that check the mode', () => {
    const root = path.resolve(import.meta.dirname, '..');
    const files = (readdirSync(root, { recursive: true }) as string[])
      .filter((f) => f.endsWith('.ts') && !f.includes('test') && !f.startsWith('tests/'))
      .filter((f) =>
        /insert\(\s*users\s*\)|insert\s+into\s+users\b/i.test(
          readFileSync(path.join(root, f), 'utf8'),
        ),
      );
    expect(files.sort()).toEqual([
      'ee/invites.ts',
      'selfHost/signup.ts',
      'services/wpOnboarding/accounts.ts',
      'storage.ts',
    ]);
  });
});
