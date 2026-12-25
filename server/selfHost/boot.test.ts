import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { inspect } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bundleTo, ROOT } from '../tests/helpers/bundle';
import { prepareSelfHost } from './boot';
import { SECRET_NAMES } from './secrets';
import { StartError } from './startErrors';

const docker = vi.hoisted(() => ({ on: false }));
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  return {
    ...fs,
    existsSync: (file: string) => (file === '/app/secrets' ? docker.on : fs.existsSync(file)),
  };
});

const DATABASE_URL = 'postgresql://user:hidden-word@127.0.0.1:1/none';

let root: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'genready-boot-'));
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  for (const name of [...SECRET_NAMES, 'APP_BASE_URL', 'SELF_HOSTED']) vi.stubEnv(name, undefined);
  vi.stubEnv('SECRETS_DIR', path.join(root, 'secrets'));
  vi.stubEnv('DATABASE_URL', DATABASE_URL);
  vi.stubEnv('DATABASE_DRIVER', undefined);
  vi.stubEnv('VITE_TURNSTILE_SITE_KEY', undefined);
  vi.stubEnv('TURNSTILE_SECRET_KEY', undefined);
  vi.stubEnv('TRUST_PROXY', undefined);
  // The port of the default address, so the start gives no warning.
  vi.stubEnv('PORT', '3030');
});

afterEach(() => {
  docker.on = false;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

describe('prepareSelfHost', () => {
  it.each([undefined, '', '0', 'true'])('does nothing for SELF_HOSTED=%j', (value) => {
    vi.stubEnv('SELF_HOSTED', value);
    vi.stubEnv('APP_BASE_URL', 'https://genready.ai/');
    vi.stubEnv('DATABASE_URL', 'wrong');
    vi.stubEnv('TURNSTILE_SECRET_KEY', 'secret');
    const before = { ...process.env };
    prepareSelfHost();
    expect({ ...process.env }).toEqual(before);
    expect(existsSync(path.join(root, 'secrets'))).toBe(false);
    expect(console.log).not.toHaveBeenCalled();
  });

  it('gives a self-hosted copy its address and its secrets', () => {
    vi.stubEnv('SELF_HOSTED', '1');
    prepareSelfHost();
    expect(process.env.APP_BASE_URL).toBe('http://localhost:3030');
    for (const name of SECRET_NAMES) expect(process.env[name]).toMatch(/^[0-9a-f]{64}$/);
    expect(existsSync(path.join(root, 'secrets/secrets.json'))).toBe(true);
    expect(console.log).toHaveBeenCalledWith(
      'This is a self-hosted copy of GenReady. Its address is http://localhost:3030 (APP_BASE_URL).',
    );
  });

  it('corrects the address for every reader', () => {
    vi.stubEnv('SELF_HOSTED', '1');
    vi.stubEnv('APP_BASE_URL', ' HTTPS://GenReady.Example.com:443/ ');
    prepareSelfHost();
    expect(process.env.APP_BASE_URL).toBe('https://genready.example.com');
  });

  it('makes no secrets when the address is wrong', () => {
    vi.stubEnv('SELF_HOSTED', '1');
    vi.stubEnv('APP_BASE_URL', 'localhost:3030');
    expect(() => prepareSelfHost()).toThrow(/APP_BASE_URL must start with http/);
    expect(existsSync(path.join(root, 'secrets'))).toBe(false);
  });

  it.each([
    [undefined, /^DATABASE_URL is not set\. .*postgresql:\/\/user:password@host:5432\/database/],
    ['  ', /^DATABASE_URL is not set\./],
    ['"postgresql://user:hidden-word@db/x"', /^DATABASE_URL must look like postgresql:/],
    ['mysql://user:hidden-word@db/x', /^DATABASE_URL must look like postgresql:/],
  ])('stops for DATABASE_URL=%j and does not show it', (value, sentence) => {
    vi.stubEnv('SELF_HOSTED', '1');
    vi.stubEnv('DATABASE_URL', value);
    let error: unknown;
    try {
      prepareSelfHost();
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(StartError);
    expect((error as Error).message).toMatch(sentence);
    expect(inspect(error)).not.toContain('hidden-word');
    expect(existsSync(path.join(root, 'secrets'))).toBe(false);
  });

  it('stops for a wrong DATABASE_DRIVER', () => {
    vi.stubEnv('SELF_HOSTED', '1');
    vi.stubEnv('DATABASE_DRIVER', 'mysql');
    expect(() => prepareSelfHost()).toThrow(/^DATABASE_DRIVER has a value that is not allowed/);
  });

  it.each([
    ['VITE_TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY'],
    ['TURNSTILE_SECRET_KEY', 'VITE_TURNSTILE_SITE_KEY'],
  ])('says that the CAPTCHA is off when only %s is set', (set, missing) => {
    vi.stubEnv('SELF_HOSTED', '1');
    vi.stubEnv(set, 'hidden-word');
    prepareSelfHost();
    expect(console.warn).toHaveBeenCalledTimes(1);
    const line = String(vi.mocked(console.warn).mock.calls[0]);
    expect(line).toContain('CAPTCHA (Turnstile) is off');
    expect(line).toContain(`${missing} is not set`);
    expect(line).not.toContain('hidden-word');
  });

  it.each(['true', 'yes', ' 1'])('says once that SELF_HOSTED=%j is not on', (value) => {
    vi.stubEnv('SELF_HOSTED', value);
    prepareSelfHost();
    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(console.warn).toHaveBeenCalledWith(
      'SELF_HOSTED has a value that is not 1, so the self-hosted mode is off. Set SELF_HOSTED=1 to turn it on.',
    );
  });

  it.each([undefined, '', ' ', '0'])('says nothing for SELF_HOSTED=%j', (value) => {
    vi.stubEnv('SELF_HOSTED', value);
    prepareSelfHost();
    expect(console.warn).not.toHaveBeenCalled();
  });

  it.each([
    [undefined, '5000'],
    ['8080', '8080'],
  ])('warns when only the port is set: PORT=%j', (port, shown) => {
    vi.stubEnv('SELF_HOSTED', '1');
    vi.stubEnv('PORT', port);
    prepareSelfHost();
    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(console.warn).toHaveBeenCalledWith(
      `APP_BASE_URL is not set, so links lead to http://localhost:3030, but GenReady listens on port ${shown}. Set APP_BASE_URL to the address where you open GenReady.`,
    );
  });

  it('says nothing about the port when APP_BASE_URL is set, or in Docker', () => {
    vi.stubEnv('SELF_HOSTED', '1');
    vi.stubEnv('PORT', '5000');
    vi.stubEnv('APP_BASE_URL', 'http://localhost:5000');
    prepareSelfHost();
    vi.stubEnv('APP_BASE_URL', undefined);
    // The image listens on 5000 and the Compose file opens it on 3030.
    docker.on = true;
    prepareSelfHost();
    expect(console.warn).not.toHaveBeenCalled();
  });

  it.each(['true', 'false', 'yes', '999.1.1.1'])('stops for TRUST_PROXY=%j', (value) => {
    vi.stubEnv('SELF_HOSTED', '1');
    vi.stubEnv('TRUST_PROXY', value);
    let error: unknown;
    try {
      prepareSelfHost();
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(StartError);
    expect((error as Error).message).toBe(
      'TRUST_PROXY has a value that is not allowed. Use the number of proxies in front of GenReady (1 for one proxy) or the IP address of the proxy. Leave it empty without a proxy.',
    );
    expect(existsSync(path.join(root, 'secrets'))).toBe(false);
  });

  it.each(['', '1', 'loopback', '172.18.0.1', 'uniquelocal, 10.0.0.0/8'])(
    'starts with TRUST_PROXY=%j',
    (value) => {
      vi.stubEnv('SELF_HOSTED', '1');
      vi.stubEnv('TRUST_PROXY', value);
      expect(() => prepareSelfHost()).not.toThrow();
    },
  );

  it('says nothing about the CAPTCHA with both keys or with none', () => {
    vi.stubEnv('SELF_HOSTED', '1');
    prepareSelfHost();
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', 'site');
    vi.stubEnv('TURNSTILE_SECRET_KEY', 'secret');
    prepareSelfHost();
    expect(console.warn).not.toHaveBeenCalled();
  });
});

describe('the start of the server', () => {
  it('imports boot.ts before everything else', () => {
    const source = readFileSync(path.join(ROOT, 'server/index.ts'), 'utf8');
    expect(source.match(/^import .*$/m)?.[0]).toBe(`import './selfHost/boot';`);
  });

  /** The start of the real bundle. It ends before the database: the migrations are not there. */
  function start(app: string, env: Record<string, string>) {
    const { status, stdout, stderr } = spawnSync(process.execPath, ['dist/index.js'], {
      cwd: app,
      env: {
        PATH: process.env.PATH,
        NODE_ENV: 'production',
        PORT: '0',
        DATABASE_URL: 'postgresql://user:password@127.0.0.1:1/none',
        ...env,
      },
      encoding: 'utf8',
      timeout: 20_000,
      killSignal: 'SIGKILL',
    });
    return { status, output: stdout + stderr };
  }

  it('has the secrets before another module reads them, also in the bundle', async () => {
    const app = await bundleTo('genready-boot-', 'server/index.ts');
    try {
      const good = start(app, { SELF_HOSTED: '1' });
      // auth.ts and security-config.ts throw at import when a secret is missing.
      expect(good.output).toContain('Security configuration validated for production');
      expect(good.output).toContain('The folder migrations/selfhost is missing');
      const file = path.join(app, 'data/secrets/secrets.json');
      const secrets = Object.values(JSON.parse(readFileSync(file, 'utf8')) as object);
      expect(secrets).toHaveLength(6);
      for (const secret of secrets) expect(good.output).not.toContain(secret);

      const wrong = start(app, { SELF_HOSTED: '1', APP_BASE_URL: 'https://example.com/genready' });
      expect(wrong.status).toBe(1);
      expect(wrong.output.trim().split('\n')).toEqual([
        expect.stringMatching(/^GenReady cannot start\. APP_BASE_URL must be only/),
      ]);

      const noDatabase = start(app, { SELF_HOSTED: '1', DATABASE_URL: '' });
      expect(noDatabase.status).toBe(1);
      expect(noDatabase.output.trim().split('\n')).toEqual([
        expect.stringMatching(/^GenReady cannot start\. DATABASE_URL is not set\./),
      ]);

      const wrongProxy = start(app, { SELF_HOSTED: '1', TRUST_PROXY: 'true' });
      expect(wrongProxy.status).toBe(1);
      expect(wrongProxy.output.trim().split('\n')).toEqual([
        expect.stringMatching(/^GenReady cannot start\. TRUST_PROXY has a value/),
      ]);

      // The cloud still refuses to start without its secrets.
      rmSync(path.join(app, 'data'), { recursive: true });
      const cloud = start(app, { SELF_HOSTED: '0' });
      expect(cloud.status).toBe(1);
      expect(cloud.output).toContain('JWT_SECRET must be set in production');
      expect(existsSync(path.join(app, 'data'))).toBe(false);
    } finally {
      rmSync(app, { recursive: true, force: true });
    }
  }, 60_000);
});
