import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkSettings } from './settingsCheck';

const SECRET = 'made-up-key-4711';
let root: string;
let file: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'genready-env-'));
  file = path.join(root, '.env');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** Also with a key of capital letters only: it looks like a name. */
const CAPITALS = 'MADEUPKEY4711';

/** Fails when a sentence repeats a value. */
function check(env: Record<string, string>, { docker = false, text = '' } = {}) {
  if (text) writeFileSync(file, `SELF_HOSTED=1\n${text}`);
  const notes = checkSettings({ env, docker, file });
  expect(JSON.stringify(notes)).not.toMatch(/made-up|4711|MADEUP/);
  return notes;
}
const texts = (...args: Parameters<typeof check>) => check(...args).map(({ message }) => message);

describe('checkSettings', () => {
  it('says nothing about the settings of docker-compose.yml', () => {
    const env = { APP_BASE_URL: 'http://localhost:3030', TRUST_PROXY: '1', HOST: '0.0.0.0' };
    expect(check(env, { docker: true })).toEqual([]);
  });

  it('says nothing about a clone without settings, or behind a proxy with https', () => {
    expect(check({})).toEqual([]);
    expect(check({ APP_BASE_URL: 'https://genready.example.com', TRUST_PROXY: '1' })).toEqual([]);
  });

  it('finds a name that is two times in .env', () => {
    const text = `GEMINI_API_KEY=${SECRET}\n# A_B=1\nA_B=2\n export GEMINI_API_KEY = ${SECRET}\n`;
    const [note, ...others] = texts({}, { text });
    expect(note).toMatch(/^GEMINI_API_KEY is 2 times in \.env\. Only the last one counts\./);
    expect(others).toEqual([]);
  });

  it.each([SECRET, CAPITALS])('does not repeat a line that is only a key: %s', (key) => {
    expect(texts({}, { text: `${key}=\n${key}=\n${key}\n` })).toEqual([]);
  });

  describe.each([SECRET, CAPITALS, `${CAPITALS}/x+y==`])('a lost line break after %s', (key) => {
    const line = `${key}GENREADY_PORT`;

    it.each([
      ['in .env', {}, { text: `${line}=3031\n${line}=3031\n` }],
      ['in the container', { [line]: '3031' }, { docker: true }],
    ])('names only the setting that it knows, %s', (_where, env, options) => {
      const notes = check(env as Record<string, string>, options);
      expect(notes).toHaveLength(1);
      expect(notes[0].state).toBe('wrong');
      expect(notes[0].message).toMatch(/GENREADY_PORT.*its own line/);
    });

    it.each([
      ['in .env', {}, { text: `GEMINI_API_KEY=${line}=3031\n` }],
      ['in the container', { GEMINI_API_KEY: `${line}=3031` }, { docker: true }],
    ])('names both settings, %s', (_where, env, options) => {
      const notes = texts(env as Record<string, string>, options);
      expect(notes).toHaveLength(1);
      expect(notes[0]).toMatch(/^GEMINI_API_KEY .*GENREADY_PORT.*its own line/);
    });
  });

  it('says nothing about names of other programs', () => {
    const text = 'E2E_DATABASE_URL=a\nE2E_DATABASE_URL=b\nMYPORT=1\nPGHOST=x\nQ=QUJD_A==\n';
    expect(texts({}, { text })).toEqual([]);
    const env = { E2E_DATABASE_URL: 'a', PGHOST: 'x', PGPASSWORD: SECRET };
    expect(texts(env, { docker: true })).toEqual([]);
  });

  it.each([
    'GEMINI_API_KEY=abc # was GENREADY_PORT=3031',
    'GEMINI_API_KEY="abc" # was GENREADY_PORT=3031',
    "GEMINI_API_KEY='a#c' # was GENREADY_PORT=3031",
    'GEMINI_API_KEY= # GENREADY_PORT=3031',
    '  # GEMINI_API_KEY=abcGENREADY_PORT=3031',
  ])('ignores a comment: %s', (line) => {
    expect(texts({}, { text: `${line}\r\n` })).toEqual([]);
  });

  it('does not look at a file that GenReady does not use', () => {
    writeFileSync(file, 'GEMINI_API_KEY=a\nGEMINI_API_KEY=b\n');
    expect(checkSettings({ env: {}, docker: false, file })).toEqual([]);
  });

  it('finds two values on one line of .env', () => {
    const text = `GEMINI_API_KEY=${SECRET}GENREADY_PORT=3031\nDATABASE_URL=postgres://a/b?x=1\n`;
    const notes = check({}, { text });
    expect(notes).toHaveLength(1);
    expect(notes[0].state).toBe('wrong');
    expect(notes[0].message).toMatch(/^GEMINI_API_KEY .*GENREADY_PORT/);
  });

  it('finds two values in one variable of the container, where it cannot see the file', () => {
    const env = { MAIL_FROM: `${SECRET}GENREADY_PORT=3031`, OTHER: 'QUJD_A==' };
    const notes = texts(env, { docker: true });
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain('MAIL_FROM');
  });

  it.each(['http://localhost:3030', 'http://127.0.0.1:3030', 'http://[::1]:3030'])(
    'accepts http for %s',
    (address) => expect(check({ APP_BASE_URL: address })).toEqual([]),
  );

  it.each(['http://genready.example.com', 'http://192.168.1.5:3030'])(
    'warns about http for %s',
    (address) => {
      const notes = check({ APP_BASE_URL: address });
      expect(notes).toHaveLength(1);
      expect(notes[0].state).toBe('note');
      expect(notes[0].message).toMatch(/APP_BASE_URL.*without encryption.*https/);
    },
  );

  it('says wrong for a value that stops the start', () => {
    const notes = check({ APP_BASE_URL: SECRET, TRUST_PROXY: 'true' });
    expect(notes.map(({ state }) => state)).toEqual(['wrong', 'wrong']);
    expect(notes[0].message).toContain('APP_BASE_URL');
    expect(notes[1].message).toContain('TRUST_PROXY');
  });

  it.each([
    ['1', false, 1],
    ['10.0.0.1', false, 1],
    ['10.0.0.1', true, 1],
    ['1', true, 0],
    ['0', false, 0],
    ['loopback', false, 0],
  ])('with TRUST_PROXY=%s and Docker %s on localhost gives %i notes', (value, docker, count) => {
    const notes = texts({ TRUST_PROXY: value }, { docker });
    expect(notes).toHaveLength(count);
    if (count) expect(notes[0]).toContain('TRUST_PROXY');
  });

  it('warns when everyone can sign up', () => {
    expect(texts({ SIGNUP_OPEN: '1' })[0]).toMatch(/SIGNUP_OPEN.*Everyone.*delete the line/);
    expect(texts({ SIGNUP_OPEN: 'true' })[0]).toMatch(/SIGNUP_OPEN.*not 1.*closed/);
    expect(texts({ SIGNUP_OPEN: '0' })).toEqual([]);
  });
});
