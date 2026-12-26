import { spawn } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bundleTo } from '../tests/helpers/bundle';
import { hasSecrets, loadOrCreateSecrets, SECRET_NAMES } from './secrets';
import { StartError } from './startErrors';

const HEX_KEYS = ['WEBHOOK_ENCRYPTION_KEY', 'SEARCH_CONSOLE_TOKEN_KEY', 'CLOUDFLARE_TOKEN_KEY'];

let root: string;
let dir: string;
let file: string;

const inEnvironment = () => Object.fromEntries(SECRET_NAMES.map((n) => [n, process.env[n]]));
const inFile = () => JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>;
const clearEnvironment = () => SECRET_NAMES.forEach((name) => vi.stubEnv(name, undefined));
const mode = (target: string) => statSync(target).mode & 0o777;

/** The sentence that a user reads when the start stops. */
function problem(run: () => void): string {
  try {
    run();
  } catch (err) {
    expect(err).toBeInstanceOf(StartError);
    return (err as Error).message;
  }
  throw new Error('The start did not stop.');
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'genready-secrets-'));
  dir = path.join(root, 'secrets');
  file = path.join(dir, 'secrets.json');
  vi.spyOn(console, 'log').mockImplementation(() => {});
  clearEnvironment();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.resetModules();
  if (existsSync(dir)) chmodSync(dir, 0o700);
  rmSync(root, { recursive: true, force: true });
});

describe('loadOrCreateSecrets', () => {
  it('makes 6 different values at the first start, in a file for this user only', () => {
    loadOrCreateSecrets(dir);
    const secrets = inFile();
    expect(Object.keys(secrets).sort()).toEqual([
      'CLOUDFLARE_TOKEN_KEY',
      'CSRF_SECRET',
      'JWT_SECRET',
      'SEARCH_CONSOLE_TOKEN_KEY',
      'SESSION_SECRET',
      'WEBHOOK_ENCRYPTION_KEY',
    ]);
    expect(new Set(Object.values(secrets)).size).toBe(6);
    for (const name of HEX_KEYS) expect(secrets[name]).toMatch(/^[0-9a-f]{64}$/);
    expect(inEnvironment()).toEqual(secrets);
    expect(mode(file)).toBe(0o600);
    expect(mode(dir)).toBe(0o700);
    expect(readdirSync(dir)).toEqual(['secrets.json']);
  });

  it('reads the same values at the second start and leaves the file alone', () => {
    loadOrCreateSecrets(dir);
    const [first, before] = [inEnvironment(), statSync(file)];
    clearEnvironment();
    loadOrCreateSecrets(dir);
    expect(inEnvironment()).toEqual(first);
    expect(statSync(file).mtimeMs).toBe(before.mtimeMs);
    expect(statSync(file).ino).toBe(before.ino);
  });

  it('lets a value in the environment win and does not write it', () => {
    vi.stubEnv('JWT_SECRET', 'my-own-value-that-is-long-enough-000');
    loadOrCreateSecrets(dir);
    expect(process.env.JWT_SECRET).toBe('my-own-value-that-is-long-enough-000');
    expect(readFileSync(file, 'utf8')).not.toContain('my-own-value');
    expect(process.env.CSRF_SECRET).toBe(inFile().CSRF_SECRET);
  });

  it('counts an empty value and spaces as missing', () => {
    vi.stubEnv('JWT_SECRET', '');
    vi.stubEnv('CSRF_SECRET', '  ');
    loadOrCreateSecrets(dir);
    expect(process.env.JWT_SECRET).toBe(inFile().JWT_SECRET);
    expect(process.env.CSRF_SECRET).toBe(inFile().CSRF_SECRET);
  });

  it('needs no folder when the environment has all 6', () => {
    for (const name of SECRET_NAMES) vi.stubEnv(name, 'a'.repeat(64));
    loadOrCreateSecrets(dir);
    expect(existsSync(dir)).toBe(false);
  });

  it.each([
    ['JWT_SECRET', 'short', /JWT_SECRET .*at least 32 characters/],
    ['WEBHOOK_ENCRYPTION_KEY', 'z'.repeat(64), /WEBHOOK_ENCRYPTION_KEY .*64 characters/],
    ['CLOUDFLARE_TOKEN_KEY', 'a'.repeat(63), /CLOUDFLARE_TOKEN_KEY .*64 characters/],
  ])('stops for a %s that its reader refuses, without the value', (name, value, sentence) => {
    vi.stubEnv(name, value);
    const message = problem(() => loadOrCreateSecrets(dir));
    expect(message).toMatch(sentence);
    expect(message).not.toContain(value);
    expect(existsSync(dir)).toBe(false);
  });

  it.each([
    ['half a file', (text: string) => text.slice(0, 200)],
    ['an empty file', () => ''],
    ['no object', () => 'null'],
    ['a list', () => '[]'],
    ['a value that is missing', (text: string) => text.replace('CSRF_SECRET', 'OTHER')],
    ['a value that is too short', (text: string) => text.replace(/("JWT_SECRET": ")\w+/, '$1abc')],
    ['a key that is not hex', (text: string) => text.replace(/(_KEY": ")\w/, '$1z')],
  ])('stops for a damaged file (%s) and never writes over it', (_name, damage) => {
    loadOrCreateSecrets(dir);
    const secrets = inEnvironment();
    const damaged = damage(readFileSync(file, 'utf8'));
    writeFileSync(file, damaged);
    clearEnvironment();
    const message = problem(() => loadOrCreateSecrets(dir));
    expect(message).toContain(file);
    expect(message).toMatch(/damaged/);
    for (const value of Object.values(secrets)) expect(message).not.toContain(value);
    expect(readFileSync(file, 'utf8')).toBe(damaged);
    expect(inEnvironment()).toEqual(Object.fromEntries(SECRET_NAMES.map((n) => [n, undefined])));
  });

  it('stops for a file that it cannot read', () => {
    mkdirSync(file, { recursive: true });
    expect(problem(() => loadOrCreateSecrets(dir))).toMatch(/cannot read .*secrets\.json.*EISDIR/);
  });

  it('stops for a link to a file that does not exist', () => {
    mkdirSync(dir);
    symlinkSync(path.join(root, 'gone.json'), file);
    expect(problem(() => loadOrCreateSecrets(dir))).toMatch(/cannot read .*secrets\.json/);
    expect(existsSync(path.join(root, 'gone.json'))).toBe(false);
  });

  it.skipIf(process.getuid?.() === 0)(
    'names the folder and the volume when it cannot write',
    () => {
      mkdirSync(dir, { mode: 0o500 });
      const message = problem(() => loadOrCreateSecrets(dir));
      expect(message).toContain(dir);
      expect(message).toMatch(/volume/);
      expect(readdirSync(dir)).toEqual([]);
    },
  );

  // Docker on some systems gives every file of a mounted folder the same rights.
  it.each([0o644, 0o640, 0o604])('warns once and starts when the file has mode %o', (rights) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    loadOrCreateSecrets(dir);
    expect(warn).not.toHaveBeenCalled();
    const secrets = inFile();
    chmodSync(file, rights);
    clearEnvironment();
    loadOrCreateSecrets(dir);
    expect(inEnvironment()).toEqual(secrets);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(/Other users of this computer can read .*secrets\.json/);
    expect(warn.mock.calls[0][0]).toContain('chmod 600');
    expect(mode(file)).toBe(rights);
  });

  it('warns once and starts when the file belongs to another user', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    loadOrCreateSecrets(dir);
    clearEnvironment();
    vi.spyOn(process, 'getuid').mockReturnValue(statSync(file).uid + 1);
    chmodSync(file, 0o644);
    loadOrCreateSecrets(dir);
    expect(process.env.JWT_SECRET).toBe(inFile().JWT_SECRET);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(/belongs to another user/);
  });

  it.each([
    ['EPERM', /hard links/],
    ['ENOTSUP', /hard links/],
    ['ENOSYS', /hard links/],
    ['EACCES', /must belong to the user/],
  ])('says what is wrong when the file cannot get its name (%s)', async (code, sentence) => {
    vi.doMock('node:fs', async (original) => ({
      ...(await original<typeof import('node:fs')>()),
      linkSync: () => {
        throw Object.assign(new Error('link'), { code });
      },
    }));
    vi.resetModules();
    try {
      const fresh = await import('./secrets');
      const run = () => fresh.loadOrCreateSecrets(dir);
      expect(run).toThrow(sentence);
      expect(run).toThrow(dir);
      expect(run).toThrow(`(${code})`);
      if (sentence.source === 'hard links') expect(run).not.toThrow(/must belong/);
      expect(readdirSync(dir)).toEqual([]);
    } finally {
      vi.doUnmock('node:fs');
    }
  });

  // Not a problem of hard links: the file could not be written at all.
  it('does not speak of hard links when it cannot write', async () => {
    vi.doMock('node:fs', async (original) => ({
      ...(await original<typeof import('node:fs')>()),
      writeFileSync: () => {
        throw Object.assign(new Error('write'), { code: 'EPERM' });
      },
    }));
    vi.resetModules();
    try {
      const fresh = await import('./secrets');
      expect(() => fresh.loadOrCreateSecrets(dir)).toThrow(/cannot write there \(EPERM\)/);
    } finally {
      vi.doUnmock('node:fs');
    }
  });

  it('never logs a value', () => {
    const logs = (['log', 'warn', 'error', 'info'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => {}),
    );
    loadOrCreateSecrets(dir);
    clearEnvironment();
    loadOrCreateSecrets(dir);
    const printed = JSON.stringify(logs.flatMap((log) => log.mock.calls));
    expect(printed).toContain(file);
    for (const value of Object.values(inFile())) expect(printed).not.toContain(value);
  });

  it('gives 12 starts at the same time the same values', async () => {
    const app = await bundleTo('genready-secrets-race-', 'server/selfHost/secrets.ts');
    try {
      const script = `
        const { loadOrCreateSecrets, SECRET_NAMES } = await import(${JSON.stringify(path.join(app, 'dist/secrets.js'))});
        console.log = () => {};
        while (Date.now() < Number(process.env.AT)) {}
        loadOrCreateSecrets(process.env.DIR);
        process.stdout.write(JSON.stringify(SECRET_NAMES.map((name) => process.env[name])));`;
      const at = Date.now() + 1500;
      const starts = Array.from({ length: 12 }, async () => {
        const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
          env: { PATH: process.env.PATH, DIR: dir, AT: String(at) },
        });
        let output = '';
        child.stdout.on('data', (data) => (output += data));
        child.stderr.on('data', (data) => (output += data));
        await new Promise((resolve) => child.once('close', resolve));
        return output;
      });
      const results = await Promise.all(starts);
      expect(new Set(results)).toEqual(new Set([JSON.stringify(Object.values(inFile()))]));
      expect(readdirSync(dir)).toEqual(['secrets.json']);
    } finally {
      rmSync(app, { recursive: true, force: true });
    }
  }, 30_000);
});

describe('the readers of the secrets', () => {
  it('accept what the first start makes', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('DATABASE_URL', 'postgresql://user:password@127.0.0.1:1/none');
    loadOrCreateSecrets(dir);

    const { encryptSecret, decryptSecret } = await import('../lib/crypto');
    for (const name of HEX_KEYS as Parameters<typeof encryptSecret>[1][]) {
      expect(decryptSecret(encryptSecret('token', name), name)).toBe('token');
    }
    const { validateSecurityConfig } = await import('../security-config');
    expect(validateSecurityConfig()).toMatchObject({
      jwtSecret: inFile().JWT_SECRET,
      csrfSecret: inFile().CSRF_SECRET,
      sessionSecret: inFile().SESSION_SECRET,
    });
    // server/auth.ts throws at import for a JWT_SECRET that it refuses.
    const { deriveSubKey } = await import('../auth');
    expect(deriveSubKey('test')).toHaveLength(32);
    const { signConsent, verifyConsent } = await import('../routes/oauth');
    const exp = Math.floor(Date.now() / 1000) + 60;
    expect(verifyConsent(signConsent({ exp } as Parameters<typeof signConsent>[0]))).toEqual({
      exp,
    });
  }, 30_000);

  it('turn on Search Console and Cloudflare only with their own switches', async () => {
    loadOrCreateSecrets(dir);
    const { isSearchConsoleConfigured } = await import('../services/searchConsole/googleClient');
    const { cloudflareState } = await import('../services/aiBots/cloudflareClient');
    expect(isSearchConsoleConfigured()).toBe(false);
    expect(cloudflareState()).toBe('not_configured');
  });
});

describe('hasSecrets, for the setup check', () => {
  it('says no before the first start, and makes nothing', () => {
    expect(hasSecrets(dir)).toBe(false);
    expect(existsSync(dir)).toBe(false);
  });

  it('says yes after it, and gives no value to the environment', () => {
    loadOrCreateSecrets(dir);
    clearEnvironment();
    expect(hasSecrets(dir)).toBe(true);
    expect(inEnvironment()).toEqual(Object.fromEntries(SECRET_NAMES.map((n) => [n, undefined])));
  });

  it('says yes without a file when the environment has every value', () => {
    for (const name of SECRET_NAMES) vi.stubEnv(name, 'a'.repeat(64));
    expect(hasSecrets(dir)).toBe(true);
  });

  it('says what is wrong with a damaged file', () => {
    mkdirSync(dir);
    writeFileSync(file, '{"JWT_SECRET":"hidden-word"');
    const message = problem(() => hasSecrets(dir));
    expect(message).toContain('is damaged');
    expect(message).not.toContain('hidden-word');
  });

  it.skipIf(process.getuid?.() === 0)('says that it cannot write in the folder', () => {
    mkdirSync(dir);
    chmodSync(dir, 0o500);
    expect(problem(() => hasSecrets(dir))).toMatch(/cannot write there \(EACCES\)/);
  });
});
