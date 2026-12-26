import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  /** The modules of a command, in the order of their load. */
  loaded: [] as string[],
  query: vi.fn(),
  end: vi.fn(async () => {}),
  getUserByEmail: vi.fn(),
  anyCase: vi.fn(),
  invalidate: vi.fn(),
  createToken: vi.fn(),
  doctor: vi.fn(),
}));
vi.mock('../db', () => {
  h.loaded.push('db');
  return { db: {}, pool: { query: h.query, end: h.end } };
});
// The real one makes files with secrets.
vi.mock('./boot', () => {
  h.loaded.push('boot');
  return {};
});
vi.mock('../storage', () => ({
  storage: {
    getUserByEmail: h.getUserByEmail,
    invalidatePasswordResetTokensForUser: h.invalidate,
    createPasswordResetToken: h.createToken,
  },
}));
vi.mock('./doctor', () => ({ runDoctor: h.doctor }));
vi.mock('../repositories/userClaims', () => ({ findUserByEmailAnyCase: h.anyCase }));

import { runCli } from '../cli';

const CLI = path.resolve(import.meta.dirname, '../cli.ts');

const out = vi.fn();
const err = vi.fn();
const run = (...args: string[]) => runCli(args, { out, err });

beforeEach(() => {
  vi.clearAllMocks();
  h.query.mockResolvedValue({ rows: [] });
  vi.stubEnv('SELF_HOSTED', '1');
  vi.stubEnv('APP_BASE_URL', 'http://localhost:3030');
  vi.stubEnv('DATABASE_URL', 'postgres://u:secret@db/x');
});
afterEach(() => vi.unstubAllEnvs());

describe('the start of the command line', () => {
  /** The real command line in a process of its own, without a database. */
  const start = (...args: string[]) =>
    spawnSync(process.execPath, ['--import', 'tsx', CLI, ...args], {
      env: { PATH: process.env.PATH, SELF_HOSTED: '1', DATABASE_URL: '' },
      encoding: 'utf8',
    });

  it('shows the commands without DATABASE_URL', () => {
    const { status, stderr } = start('help');
    expect(stderr).toBe(
      'Commands:\n  doctor  checks the setup: what works, what is missing, and what to do next\n  reset-password <email>  prints a link that sets a new password\n',
    );
    expect(status).toBe(1);
  }, 30_000);

  it('says what is missing when a command needs the database', () => {
    const { status, stderr } = start('reset-password', 'a@example.com');
    expect(stderr).toBe('DATABASE_URL is not set. Run this command where GenReady itself runs.\n');
    expect(status).toBe(1);
  }, 30_000);
});

describe('the command line of a self-hosted copy', () => {
  // First: afterwards the database module is loaded.
  it.each([undefined, '0', 'true'])(
    'refuses with SELF_HOSTED=%j, without the database',
    async (mode) => {
      vi.stubEnv('SELF_HOSTED', mode);
      expect(await run('reset-password', 'a@example.com')).toBe(1);
      expect(err.mock.calls.flat().join()).toContain('only in a self-hosted copy');
      expect(h.loaded).toEqual([]);
      expect(h.createToken).not.toHaveBeenCalled();
    },
  );

  it('says that SELF_HOSTED has a wrong value, but not in the cloud', async () => {
    vi.stubEnv('SELF_HOSTED', 'true');
    expect(await run('doctor')).toBe(1);
    expect(err.mock.calls.flat().join()).toContain('a value that is not 1');
    err.mockClear();
    vi.stubEnv('SELF_HOSTED', '0');
    expect(await run('doctor')).toBe(1);
    expect(err).toHaveBeenCalledTimes(1);
    expect(h.doctor).not.toHaveBeenCalled();
  });

  it.each([0, 1])('gives back the exit code %i of doctor, without the start', async (code) => {
    vi.stubEnv('LOG_LEVEL', undefined);
    h.doctor.mockResolvedValue(code);
    expect(await run('doctor')).toBe(code);
    // The start would stop at the first wrong setting, and make the secrets.
    expect(h.loaded).toEqual([]);
  });

  it.each([
    [[]],
    [['unknown']],
    [['doctor', 'a']],
    [['toString']],
    [['reset-password']],
    [['reset-password', 'a', 'b']],
  ])('shows the commands for %j', async (args) => {
    expect(await run(...args)).toBe(1);
    expect(err.mock.calls.flat().join('\n')).toContain('reset-password <email>');
    expect(h.query).not.toHaveBeenCalled();
    expect(h.loaded).toEqual([]);
  });

  it('loads the secrets and the address before the database', async () => {
    await run('reset-password', 'a@example.com');
    expect(h.loaded).toEqual(['boot', 'db']);
  });

  it('prints a link that ends after 1 hour', async () => {
    h.getUserByEmail.mockResolvedValue({ id: 'u1' });
    const before = Date.now();
    expect(await run('reset-password', 'a@example.com')).toBe(0);
    const [{ userId, token, expiresAt }] = h.createToken.mock.calls[0];
    expect(userId).toBe('u1');
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(expiresAt.getTime() - before).toBeGreaterThanOrEqual(3_600_000);
    expect(expiresAt.getTime() - before).toBeLessThan(3_610_000);
    expect(h.invalidate.mock.invocationCallOrder[0]).toBeLessThan(
      h.createToken.mock.invocationCallOrder[0],
    );
    expect(out.mock.calls.flat().join('\n')).toContain(
      `http://localhost:3030/reset-password?token=${token}`,
    );
    expect(h.end).toHaveBeenCalled();
  });

  it.each([undefined, '', ' '])(
    'uses the address of the Compose file when APP_BASE_URL is %j',
    async (address) => {
      vi.stubEnv('APP_BASE_URL', address);
      h.getUserByEmail.mockResolvedValue({ id: 'u1' });
      expect(await run('reset-password', 'a@example.com')).toBe(0);
      expect(out.mock.calls.flat().join('\n')).toMatch(
        /^http:\/\/localhost:3030\/reset-password\?token=[0-9a-f]{64}$/m,
      );
    },
  );

  it('gives exit code 1 and a sentence for an unknown email', async () => {
    h.getUserByEmail.mockResolvedValue(undefined);
    h.anyCase.mockResolvedValue(undefined);
    expect(await run('reset-password', 'nobody@example.com')).toBe(1);
    expect(err.mock.calls).toEqual([['No account has the email nobody@example.com.']]);
    expect(out).not.toHaveBeenCalled();
    expect(h.createToken).not.toHaveBeenCalled();
    expect(h.end).toHaveBeenCalled();
  });

  it('says that DATABASE_URL is missing', async () => {
    vi.stubEnv('DATABASE_URL', '');
    expect(await run('reset-password', 'a@example.com')).toBe(1);
    expect(err.mock.calls.flat().join()).toContain('DATABASE_URL is not set');
  });

  it('says why the database does not answer, without its address', async () => {
    h.query.mockRejectedValue(
      Object.assign(new Error('connect postgres://u:secret@db'), { code: 'ECONNREFUSED' }),
    );
    expect(await run('reset-password', 'a@example.com')).toBe(1);
    const text = err.mock.calls.flat().join();
    expect(text).toContain('nothing answers at the host and port');
    expect(text).not.toContain('secret');
  });

  it('does not print the query of an error that nobody expected', async () => {
    h.getUserByEmail.mockResolvedValue({ id: 'u1' });
    h.createToken.mockRejectedValue(
      Object.assign(new Error('Failed query: insert ... params: secret-token'), {
        cause: { code: '42P01' },
      }),
    );
    expect(await run('reset-password', 'a@example.com')).toBe(1);
    const text = err.mock.calls.flat().join();
    expect(text).toContain('42P01');
    expect(text).not.toContain('secret-token');
  });
});
