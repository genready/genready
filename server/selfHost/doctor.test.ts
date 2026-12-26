import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NEWER_VERSION, StartError } from './startErrors';

const SECRET = 'made-up-key-4711';

const h = vi.hoisted(() => ({
  docker: true,
  query: vi.fn(),
  end: vi.fn(async () => {}),
  updates: vi.fn(),
  hasSecrets: vi.fn(),
  extractor: vi.fn(),
  launch: vi.fn(),
  close: vi.fn(async () => {}),
}));
vi.mock('../db', () => ({ db: {}, pool: { query: h.query, end: h.end } }));
vi.mock('./migrate', () => ({ countMissingUpdates: h.updates }));
vi.mock('./secrets', () => ({
  hasSecrets: h.hasSecrets,
  secretsFolder: () => 'secrets',
  inDocker: () => h.docker,
}));
vi.mock('../services/extractorService', () => ({ checkExtractorHealth: h.extractor }));
vi.mock('../services/browserRenderer', () => ({
  isBrowserEnabled: () => process.env.PLAYWRIGHT_ENABLED === 'true',
  launchChromium: h.launch,
}));

import { runDoctor } from './doctor';
import { SERVICES } from './services';

const fetchMock = vi.fn<typeof fetch>();

/** The output. Fails when it holds a secret, a part of one, or the address of the database. */
async function doctor(): Promise<{ code: number; text: string }> {
  const lines: string[] = [];
  const code = await runDoctor((line) => lines.push(line));
  const text = lines.join('\n');
  expect(text).not.toMatch(/made-up|4711|postgres:\/\/|db\.invalid/);
  return { code, text };
}

beforeEach(() => {
  vi.clearAllMocks();
  h.docker = true;
  h.query.mockResolvedValue({ rows: [] });
  h.updates.mockResolvedValue(0);
  h.hasSecrets.mockReturnValue(true);
  h.extractor.mockResolvedValue(true);
  h.launch.mockResolvedValue({ close: h.close });
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockRejectedValue(new Error('no network in a test'));
  for (const name of SERVICES.flatMap(({ env }) => env)) vi.stubEnv(name, undefined);
  vi.stubEnv('DATABASE_URL', `postgres://user:${SECRET}@db.invalid/x`);
  vi.stubEnv('DATABASE_DRIVER', undefined);
  vi.stubEnv('PLAYWRIGHT_ENABLED', 'true');
  vi.stubEnv('APP_BASE_URL', 'http://localhost:3030');
  vi.stubEnv('TRUST_PROXY', '1');
  vi.stubEnv('SIGNUP_OPEN', undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('doctor', () => {
  it('ends with 0 when only optional services are missing', async () => {
    const { code, text } = await doctor();
    expect(code).toBe(0);
    expect(text).toMatch(
      /OK +Database\n +OK +Tables\n +OK +Secrets\n +OK +Text extractor\n +OK +Browser\n/,
    );
    expect(text).toContain('GenReady has everything that it needs.');
    expect(text).toContain(`Optional services that are not set up: ${SERVICES.length}.`);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(h.close).toHaveBeenCalled();
    expect(h.end).toHaveBeenCalled();
  });

  it('says for each missing service what it adds, what to set, and where to read more', async () => {
    const { text } = await doctor();
    for (const { name, unlocks, env, docs } of SERVICES) {
      expect(text).toContain(`missing      ${name}, `);
      expect(text).toContain(`Adds: ${unlocks}.`);
      for (const one of env) expect(text).toContain(one);
      expect(text).toContain(docs);
    }
  });

  it('does not ask for a second AI key', async () => {
    vi.stubEnv('GEMINI_API_KEY', SECRET);
    fetchMock.mockResolvedValue(new Response('{}'));
    const { code, text } = await doctor();
    expect(code).toBe(0);
    expect(text).toMatch(/OK +Google Gemini\n/);
    expect(text).toContain('Groq: not needed, one AI key is enough.');
    expect(text).toContain(`Optional services that are not set up: ${SERVICES.length - 4}.`);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('ends with 1 for a refused key', async () => {
    vi.stubEnv('GROQ_API_KEY', SECRET);
    fetchMock.mockResolvedValue(new Response(`bad key ${SECRET}`, { status: 401 }));
    const { code, text } = await doctor();
    expect(code).toBe(1);
    expect(text).toMatch(/wrong +Groq\n +Groq refused GROQ_API_KEY\..*\n +Help: .*keys\.md#groq/);
    expect(text).toContain('1 thing above must be corrected.');
  });

  it('ends with 0 when it cannot reach a provider', async () => {
    vi.stubEnv('GROQ_API_KEY', SECRET);
    const { code, text } = await doctor();
    expect(code).toBe(0);
    expect(text).toMatch(/not checked +Groq\n +No answer from Groq/);
    expect(text).toContain('A service that is not checked can still work.');
  });

  it('says one time that a key has a second value inside', async () => {
    vi.stubEnv('GROQ_API_KEY', `${SECRET}GENREADY_PORT=3031`);
    const { code, text } = await doctor();
    expect(code).toBe(1);
    expect(text.match(/GROQ_API_KEY also has GENREADY_PORT/g)).toHaveLength(1);
  });

  it.each([
    [
      'Database',
      () =>
        h.query.mockRejectedValue(Object.assign(new Error(`${SECRET}`), { code: 'ECONNREFUSED' })),
      /nothing answers at the host and port/,
    ],
    ['Database', () => vi.stubEnv('DATABASE_URL', ''), /Set DATABASE_URL/],
    ['Database', () => vi.stubEnv('DATABASE_URL', SECRET), /DATABASE_URL must look like/],
    ['Tables', () => h.updates.mockResolvedValue(2), /2 updates .* the start makes them/],
    ['Tables', () => h.updates.mockRejectedValue(new StartError(NEWER_VERSION)), /newer version/],
    [
      'Tables',
      () => h.updates.mockRejectedValue(Object.assign(new Error(SECRET), { code: '42501' })),
      /The check failed \(42501\)/,
    ],
    ['Secrets', () => h.hasSecrets.mockReturnValue(false), /first start makes the file/],
    [
      'Secrets',
      () =>
        h.hasSecrets.mockImplementation(() => {
          throw new StartError('GenReady cannot read the file');
        }),
      /cannot read the file/,
    ],
    ['Text extractor', () => h.extractor.mockResolvedValue(false), /docker compose logs extractor/],
    ['Browser', () => h.launch.mockRejectedValue(new Error(SECRET)), /docker compose pull/],
    ['Browser', () => vi.stubEnv('PLAYWRIGHT_ENABLED', ''), /Set PLAYWRIGHT_ENABLED=true/],
  ])('ends with 1 when this part fails: %s (case %#)', async (name, breakIt, sentence) => {
    breakIt();
    const { code, text } = await doctor();
    expect(code).toBe(1);
    expect(text).toMatch(new RegExp(`(wrong|missing) +${name}\\n`));
    expect(text).toMatch(sentence);
    expect(text).toContain('install.md#if-something-does-not-work');
    // The other parts still have their line.
    expect(text).toMatch(/OK +(Secrets|Browser)\n/);
  });

  it('does not check the tables of a database that does not answer', async () => {
    h.query.mockRejectedValue(new Error('timeout'));
    const { text } = await doctor();
    expect(text).toMatch(/not checked +Tables\n/);
    expect(h.updates).not.toHaveBeenCalled();
  });

  it('gives up on a part that hangs', async () => {
    vi.useFakeTimers();
    try {
      h.launch.mockReturnValue(new Promise(() => {}));
      const result = doctor();
      await vi.advanceTimersByTimeAsync(21_000);
      const { code, text } = await result;
      expect(code).toBe(1);
      expect(text).toMatch(/wrong +Browser\n +It did not answer in 20 seconds/);
    } finally {
      vi.useRealTimers();
    }
  });

  describe('in a clone', () => {
    beforeEach(() => {
      h.docker = false;
      vi.stubEnv('TRUST_PROXY', undefined);
      h.extractor.mockResolvedValue(false);
    });

    it.each([
      ['off', undefined, /Set PLAYWRIGHT_ENABLED=true/],
      ['not there', 'true', /npx playwright install/],
    ])('needs no text extractor and no browser (%s)', async (_case, enabled, step) => {
      vi.stubEnv('PLAYWRIGHT_ENABLED', enabled);
      h.launch.mockRejectedValue(new Error('no browser'));
      const { code, text } = await doctor();
      expect(code).toBe(0);
      expect(text).toMatch(/missing +Text extractor\n.*uvicorn scripts\.extractor:app/s);
      expect(text).toMatch(/missing +Browser\n/);
      expect(text).toMatch(step);
      expect(text).not.toMatch(/docker/i);
      expect(text).toContain('GenReady has everything that it needs.');
      expect(text).toContain('After a change in .env, start GenReady again.');
      // Not among the parts that it needs.
      const needed = text.slice(0, text.indexOf('\n\n'));
      expect(needed).toMatch(/Secrets/);
      expect(needed).not.toMatch(/extractor|Browser/);
    });

    it('still ends with 1 when the database is missing', async () => {
      vi.stubEnv('DATABASE_URL', '');
      expect((await doctor()).code).toBe(1);
    });
  });

  it('shows the notes about the settings without a change of the exit code', async () => {
    vi.stubEnv('SIGNUP_OPEN', '1');
    const { code, text } = await doctor();
    expect(code).toBe(0);
    expect(text).toMatch(/\nSettings\n +note +SIGNUP_OPEN is on\./);
  });
});
