import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadEnvFile } from './envFile';

const ROOT = path.resolve(import.meta.dirname, '../..');
const NOT_USED = 'The file .env is not used, because it does not have SELF_HOSTED=1.';
let root: string;
let file: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'genready-env-'));
  file = path.join(root, '.env');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('loadEnvFile', () => {
  const say = vi.fn();
  beforeEach(() => say.mockClear());
  function load(text: string | null, env: NodeJS.ProcessEnv = {}) {
    if (text !== null) writeFileSync(file, text);
    loadEnvFile(env, file, say);
    return env;
  }

  it('uses the file of a self-hosted copy', () => {
    expect(load('SELF_HOSTED=1\nDATABASE_URL="postgres://a/b" # mine\n')).toEqual({
      SELF_HOSTED: '1',
      DATABASE_URL: 'postgres://a/b',
    });
    expect(say).not.toHaveBeenCalled();
  });

  it.each([
    ['without the line', 'DATABASE_URL=postgres://a/b\n'],
    ['with the line as a comment', '# SELF_HOSTED=1\nDATABASE_URL=postgres://a/b\n'],
    ['with SELF_HOSTED=0', 'SELF_HOSTED=0\nDATABASE_URL=postgres://a/b\n'],
    ['with another value', 'SELF_HOSTED=true\nDATABASE_URL=postgres://a/b\n'],
    // `.env.example` and `.env.cloud.example` in one file.
    ['with both, the last one 0', 'SELF_HOSTED=1\nDATABASE_URL=postgres://a/b\nSELF_HOSTED=0\n'],
  ])('does not use a file %s, and says so', (_case, text) => {
    expect(load(text)).toEqual({});
    expect(say.mock.calls).toEqual([[NOT_USED]]);
  });

  it('looks at the file, not at the shell', () => {
    const env = { SELF_HOSTED: '1' };
    expect(load('DATABASE_URL=postgres://a/b\n', env)).toEqual({ SELF_HOSTED: '1' });
    expect(say.mock.calls).toEqual([[NOT_USED]]);
  });

  it('says nothing without a file', () => {
    expect(load(null)).toEqual({});
    expect(say).not.toHaveBeenCalled();
  });

  it('does not stop at a file that it cannot read', () => {
    mkdirSync(file);
    expect(load(null)).toEqual({});
    expect(say.mock.calls).toEqual([
      ['The file .env is not used, because GenReady cannot read it (EISDIR).'],
    ]);
  });

  it('lets a value of the shell win, also an empty one', () => {
    const env = load('SELF_HOSTED=1\nPORT=5000\nHOST=0.0.0.0\n', { PORT: '5001', HOST: '' });
    expect(env).toEqual({ SELF_HOSTED: '1', PORT: '5001', HOST: '' });
  });
});

describe('npm run dev and npm run doctor', () => {
  const { scripts } = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const FLAGS = '--import ./server/selfHost/loadEnv.ts';

  it('read .env only with this rule', () => {
    expect(scripts.dev).toBe(`NODE_ENV=development tsx ${FLAGS} server/index.ts`);
    expect(scripts.doctor).toBe(`tsx ${FLAGS} server/cli.ts doctor`);
    // The server of the cloud gets its settings from PM2.
    expect(scripts.start).toBe('NODE_ENV=production node dist/index.js');
  });

  /** What a program sees that starts as `npm run dev` does, in a folder with this .env. */
  function start(text: string) {
    writeFileSync(file, text);
    const probe = path.join(root, 'probe.ts');
    writeFileSync(probe, 'console.log(JSON.stringify([process.env.A_NAME, process.env.PORT]));');
    const loader = path.join(ROOT, 'server/selfHost/loadEnv.ts');
    const tsx = path.join(ROOT, 'node_modules/.bin/tsx');
    const { PATH, HOME } = process.env;
    const run = spawnSync(tsx, ['--import', loader, probe], {
      cwd: root,
      encoding: 'utf8',
      env: { PATH, HOME, PORT: '5001' },
    });
    return { out: run.stdout.trim(), err: run.stderr.trim() };
  }

  it('give the program the values of the file', { timeout: 60_000 }, () => {
    const text = 'A_NAME=yes\nPORT=5000\n';
    expect(start(`SELF_HOSTED=1\n${text}`)).toEqual({ out: '["yes","5001"]', err: '' });
    expect(start(text)).toEqual({ out: '[null,"5001"]', err: NOT_USED });
  });
});
