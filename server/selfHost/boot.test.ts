import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bundleTo, ROOT } from '../tests/helpers/bundle';
import { prepareSelfHost } from './boot';
import { SECRET_NAMES } from './secrets';

let root: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'genready-boot-'));
  vi.spyOn(console, 'log').mockImplementation(() => {});
  for (const name of [...SECRET_NAMES, 'APP_BASE_URL', 'SELF_HOSTED']) vi.stubEnv(name, undefined);
  vi.stubEnv('SECRETS_DIR', path.join(root, 'secrets'));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

describe('prepareSelfHost', () => {
  it.each([undefined, '', '0', 'true'])('does nothing for SELF_HOSTED=%j', (value) => {
    vi.stubEnv('SELF_HOSTED', value);
    vi.stubEnv('APP_BASE_URL', 'https://genready.ai/');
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
