import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KEYS_GUIDE_URL } from '@shared/selfHost';
import { KEYS_GUIDE_ANCHORS, SERVICES } from './services';

/** In every value and in every answer below, so a test sees it when a text repeats it. */
const KEY = 'made-up-key-4711';

interface Answers {
  good: [number, unknown];
  refused: [number, unknown];
}
const oauth: Answers = {
  good: [400, { error: 'invalid_grant', error_description: KEY }],
  refused: [401, { error: 'invalid_client', error_description: KEY }],
};
const bearer: Answers = { good: [200, { data: [KEY] }], refused: [401, { error: KEY }] };
/** What each provider answers. The refused ones were recorded with made-up keys. */
const ANSWERS: Record<string, Answers> = {
  gemini: {
    good: [200, { name: KEY }],
    refused: [400, { error: { message: KEY, details: [{ reason: 'API_KEY_INVALID' }] } }],
  },
  groq: bearer,
  openai: { ...bearer, refused: [401, { error: { message: KEY, code: 'invalid_api_key' } }] },
  anthropic: bearer,
  openrouter: bearer,
  'google-sign-in': oauth,
  'search-console': oauth,
  'ai-visibility': bearer,
  listen: { ...bearer, good: [200, [{ name: KEY, type: 'serp' }]] },
  'ai-bot-visits': oauth,
  email: { ...bearer, refused: [400, { name: 'validation_error', message: 'API key is invalid' }] },
  screenshots: { good: [400, { message: 'url is missing' }], refused: [401, { message: KEY }] },
  captcha: {
    good: [200, { success: false, 'error-codes': ['invalid-input-response'] }],
    refused: [400, { success: false, 'error-codes': ['invalid-input-secret'] }],
  },
};

const fetchMock = vi.fn<typeof fetch>();
const answer = ([status, body]: [number, unknown]) =>
  fetchMock.mockImplementation(async () => new Response(JSON.stringify(body), { status }));

const NAMES = [...new Set(SERVICES.flatMap((service) => service.env))];
const isSwitch = (name: string) => name.endsWith('_ENABLED');
const setAll = () => NAMES.forEach((name) => vi.stubEnv(name, isSwitch(name) ? '1' : KEY));
const service = (id: string) => SERVICES.find((one) => one.id === id)!;
/** Fails when a result repeats the key. */
async function check(id: string) {
  const result = await service(id).check();
  expect(JSON.stringify(result)).not.toContain(KEY);
  return result;
}

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
  vi.stubEnv('GEMINI_MODEL', undefined);
  for (const name of NAMES) vi.stubEnv(name, undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const IDS = SERVICES.map(({ id }) => id);

describe('the list of the optional services', () => {
  it('has an answer in this test for each one', () => {
    expect(Object.keys(ANSWERS).sort()).toEqual([...IDS].sort());
  });

  it('names each variable in .env.example, as a comment', () => {
    const example = readFileSync(path.resolve(import.meta.dirname, '../../.env.example'), 'utf8');
    for (const name of NAMES) expect(example).toMatch(new RegExp(`^# ${name}=`, 'm'));
  });

  it('gives each one its own heading in the guide', () => {
    expect(new Set(KEYS_GUIDE_ANCHORS).size).toBe(SERVICES.length);
    expect(SERVICES.map(({ docs }) => docs)).toEqual(
      KEYS_GUIDE_ANCHORS.map((anchor) => `${KEYS_GUIDE_URL}#${anchor}`),
    );
    for (const anchor of KEYS_GUIDE_ANCHORS) expect(anchor).toMatch(/^[a-z]+(-[a-z]+)*$/);
  });
});

describe.each(IDS)('the check of %s', (id) => {
  it.each([undefined, '', '   '])('says missing for %j, without a request', async (value) => {
    for (const name of NAMES) vi.stubEnv(name, value);
    const result = await check(id);
    expect(result.state).toBe('missing');
    for (const name of service(id).env) expect(result.message).toContain(name);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('says OK for a good key, after one request', async () => {
    setAll();
    answer(ANSWERS[id].good);
    expect(await check(id)).toEqual({ state: 'OK' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('says wrong for a refused key, and names its variable', async () => {
    setAll();
    answer(ANSWERS[id].refused);
    const result = await check(id);
    expect(result.state).toBe('wrong');
    expect(service(id).env.some((name) => result.message?.includes(name))).toBe(true);
  });

  it.each([429, 500, 503])('does not judge the key after an answer %i', async (status) => {
    setAll();
    answer([status, { message: KEY }]);
    const result = await check(id);
    expect(result.state).toBe('not checked');
    expect(result.message).toContain(String(status));
  });

  it('does not judge the key without a network', async () => {
    setAll();
    fetchMock.mockRejectedValue(new TypeError(`fetch failed for ${KEY}`));
    expect((await check(id)).state).toBe('not checked');
  });

  it('gives every request a time limit', async () => {
    setAll();
    answer(ANSWERS[id].good);
    await check(id);
    expect(fetchMock.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it('never sends a value that cannot be a key', async () => {
    setAll();
    const name = service(id).env.find((one) => !isSwitch(one) && one !== 'MAIL_FROM')!;
    for (const value of [`"${KEY}`, `${KEY} x`, `\u201c${KEY}\u201d`, `${KEY}GENREADY_PORT=3031`]) {
      vi.stubEnv(name, value);
      const result = await check(id);
      expect(result.state).toBe('wrong');
      expect(result.message).toContain(name);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('the requests', () => {
  it('ask nothing that costs money', async () => {
    setAll();
    fetchMock.mockImplementation(async () => new Response('{}'));
    for (const id of IDS) await check(id);
    const sent = fetchMock.mock.calls.map(
      ([url, init]) => `${init?.method ?? 'GET'} ${String(url).replaceAll(KEY, 'KEY')}`,
    );
    expect(sent).toEqual([
      'GET https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite',
      'GET https://api.groq.com/openai/v1/models',
      'GET https://api.openai.com/v1/models',
      'GET https://api.anthropic.com/v1/models?limit=1',
      'GET https://openrouter.ai/api/v1/key',
      'POST https://oauth2.googleapis.com/token',
      'POST https://oauth2.googleapis.com/token',
      'GET https://api.cloro.dev/v1/countries?model=chatgpt',
      'GET https://api.brightdata.com/zone/get_active_zones',
      'POST https://dash.cloudflare.com/oauth2/token',
      'GET https://api.resend.com/domains',
      // Without the address of a page there is nothing to take a picture of.
      'GET https://api.site-shot.com/?userkey=KEY&response_type=json',
      'POST https://challenges.cloudflare.com/turnstile/v0/siteverify',
    ]);
  });
});

describe('special answers', () => {
  beforeEach(setAll);

  it.each([undefined, '0', 'true', ' 1'])('says missing when a switch is %j', async (value) => {
    vi.stubEnv('SEARCH_CONSOLE_ENABLED', value);
    expect(await check('search-console')).toEqual({
      state: 'missing',
      message: 'Set SEARCH_CONSOLE_ENABLED=1.',
    });
  });

  it('says that a wrong GEMINI_MODEL is the problem, not the key', async () => {
    vi.stubEnv('GEMINI_MODEL', 'models/nope');
    answer([404, {}]);
    const result = await check('gemini');
    expect(result.state).toBe('wrong');
    expect(result.message).toContain('GEMINI_MODEL');
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/v1beta\/models\/nope$/);
  });

  it('says wrong for a key that Google blocked, but not for a proxy that answers 403', async () => {
    answer([403, { error: { status: 'PERMISSION_DENIED', message: KEY } }]);
    expect((await check('gemini')).state).toBe('wrong');
    answer([403, { error: 'Blocked by the company network' }]);
    expect((await check('gemini')).state).toBe('not checked');
  });

  it('accepts a key of Resend that may only send', async () => {
    answer([401, { name: 'restricted_api_key', message: 'restricted to only send emails' }]);
    expect((await check('email')).state).toBe('OK');
  });

  it('does not call a key of OpenAI wrong when it may not list the models', async () => {
    answer([403, { error: { message: 'Missing scopes: api.model.read' } }]);
    expect((await check('openai')).state).toBe('not checked');
    answer([401, { error: { message: 'Missing scopes: api.model.read' } }]);
    expect((await check('openai')).state).toBe('not checked');
  });

  it('says that Listen also needs OpenRouter, before a request', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', '');
    expect(await check('listen')).toEqual({ state: 'missing', message: 'Set OPENROUTER_API_KEY.' });
    expect(service('listen').free).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('says that the zone does not exist when the key of Bright Data is good', async () => {
    answer([200, [{ name: 'other', type: 'serp' }]]);
    const result = await check('listen');
    expect(result.state).toBe('wrong');
    expect(result.message).toContain('BRIGHTDATA_SERP_ZONE');
  });

  it('allows a name in MAIL_FROM', async () => {
    vi.stubEnv('MAIL_FROM', 'GenReady <no-reply@example.com>');
    answer([200, {}]);
    expect((await check('email')).state).toBe('OK');
  });
});
