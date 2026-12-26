import { describe, it, expect } from 'vitest';
import { redactSecretPath, redactSecretPathsDeep } from './redactSecretPath';

const TOKEN = 'Zk3-_aB9'.repeat(5) + 'xyz';

describe('redactSecretPath', () => {
  it.each([
    ['/api/ee/invites/TOKEN', '/api/ee/invites/:token'],
    ['/api/ee/invites/TOKEN/accept', '/api/ee/invites/:token/accept'],
    ['/api/ee/invites/TOKEN/signup', '/api/ee/invites/:token/signup'],
    ['/invite/TOKEN', '/invite/:token'],
    ['/invite/TOKEN/', '/invite/:token/'],
    ['/invite//TOKEN', '/invite//:token'],
    ['/invite%2FTOKEN', '/invite%2F:token'],
    ['/api/ee/invites%2fTOKEN/accept', '/api/ee/invites%2f:token/accept'],
    ['/API/EE/Invites/TOKEN/accept', '/API/EE/Invites/:token/accept'],
  ])('masks the token in %s', (input, expected) => {
    expect(redactSecretPath(input.replace('TOKEN', TOKEN))).toBe(expected);
  });

  it('masks the token inside a full URL and in text', () => {
    expect(redactSecretPath(`https://genready.ai/invite/${TOKEN}`)).toBe(
      'https://genready.ai/invite/:token',
    );
    expect(redactSecretPath(`POST /api/ee/invites/${TOKEN}/signup 201 in 8ms`)).toBe(
      'POST /api/ee/invites/:token/signup 201 in 8ms',
    );
  });

  it('masks the token in the percent-encoded form of a path', () => {
    expect(redactSecretPath(`/auth/login?returnTo=%2Finvite%2F${TOKEN}&x=1`)).toBe(
      '/auth/login?returnTo=%2Finvite%2F:token&x=1',
    );
    expect(redactSecretPath(`%2Fapi%2Fee%2Finvites%2F${TOKEN}%2Faccept`)).toBe(
      '%2Fapi%2Fee%2Finvites%2F:token%2Faccept',
    );
  });

  it('keeps the query string and stops at it', () => {
    expect(redactSecretPath(`/invite/${TOKEN}?utm_source=mail`)).toBe(
      '/invite/:token?utm_source=mail',
    );
  });

  it('leaves every other path unchanged', () => {
    for (const path of [
      '/api/ee/team',
      '/api/ee/team/invites',
      '/api/ee/team/invites/11111111-1111-4111-8111-111111111111/resend',
      '/api/ee/invites',
      '/api/ee/invites/',
      '/invite',
      '/pricing',
      '/api/auth/user',
    ]) {
      expect(redactSecretPath(path)).toBe(path);
    }
  });
});

describe('redactSecretPathsDeep', () => {
  it('masks strings in nested objects and arrays and keeps the other values', () => {
    const input = {
      path: `/invite/${TOKEN}`,
      n: 3,
      ok: true,
      none: null,
      nested: {
        url: `https://x.test/api/ee/invites/${TOKEN}/accept`,
        list: [`/invite/${TOKEN}`, 1],
      },
    };
    expect(redactSecretPathsDeep(input)).toEqual({
      path: '/invite/:token',
      n: 3,
      ok: true,
      none: null,
      nested: { url: 'https://x.test/api/ee/invites/:token/accept', list: ['/invite/:token', 1] },
    });
    // The input is not changed.
    expect(input.path).toContain(TOKEN);
  });

  it('stops at a depth limit instead of looping on a cycle', () => {
    const a: Record<string, unknown> = { path: `/invite/${TOKEN}` };
    a.self = a;
    expect(() => redactSecretPathsDeep(a)).not.toThrow();
  });
});
