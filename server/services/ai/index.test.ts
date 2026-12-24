import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import Groq from 'groq-sdk';
import { ApiError } from '@google/genai';

const h = vi.hoisted(() => ({
  setting: undefined as { value: string } | undefined,
}));
vi.mock('../../storage', () => ({
  storage: {
    getAppSetting: vi.fn(async () => h.setting),
    getAIPrompt: vi.fn(async () => ({ isActive: true, prompt: 'Describe: {{content}}' })),
  },
}));

/** Any text counts as a key. No test calls a real API. */
const PLACEHOLDER = 'placeholder';
const KEY_NAMES = ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GROQ_API_KEY'];

async function load(env: Record<string, string> = {}) {
  vi.resetModules();
  for (const name of KEY_NAMES) vi.stubEnv(name, undefined);
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  const ai = await import('./index');
  const { AIProviderFactory } = await import('./factory');
  await ai.aiService.ensureInitialized();
  return { ...ai, factory: AIProviderFactory.getInstance() };
}

/** Replaces the network call of a provider. No test here reaches a real API. */
function stubGroq(factory: { getProvider(type: 'groq'): unknown }, create: () => Promise<unknown>) {
  const provider = factory.getProvider('groq') as { client: unknown };
  provider.client = { chat: { completions: { create } } };
}
function stubGemini(
  factory: { getProvider(type: 'gemini'): unknown },
  generateContent: () => Promise<unknown>,
) {
  const provider = factory.getProvider('gemini') as { client: unknown };
  provider.client = { models: { generateContent } };
}
const groqError = (status: number, message = 'refused') =>
  Groq.APIError.generate(status, { error: { message } }, message, {});

beforeEach(() => {
  h.setting = undefined;
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('the start of the AI service', () => {
  it.each([undefined, '0'])('reads its setting at once with SELF_HOSTED=%s', async (value) => {
    vi.resetModules();
    vi.stubEnv('SELF_HOSTED', value);
    const { storage } = await import('../../storage');
    vi.mocked(storage.getAppSetting).mockClear();
    await import('./index');
    expect(storage.getAppSetting).toHaveBeenCalledTimes(1);
  });

  // The tables of a self-hosted copy may not exist yet when this module loads.
  it('waits for the first use in a self-hosted copy, and reads it once', async () => {
    vi.resetModules();
    vi.stubEnv('SELF_HOSTED', '1');
    const { storage } = await import('../../storage');
    vi.mocked(storage.getAppSetting).mockClear();
    const { aiService } = await import('./index');
    expect(storage.getAppSetting).not.toHaveBeenCalled();
    await Promise.all([aiService.ensureInitialized(), aiService.ensureInitialized()]);
    expect(storage.getAppSetting).toHaveBeenCalledTimes(1);
  });
});

describe('aiUnavailableReason', () => {
  it.each([
    [401, 'key_refused'],
    [403, 'key_refused'],
    [429, 'limit_reached'],
    [404, 'error'],
    [500, 'error'],
  ])('status %i gives %s', async (status, reason) => {
    const { aiUnavailableReason } = await load();
    expect(aiUnavailableReason({ status })).toBe(reason);
  });

  // Google answers a wrong key with 400, not 401.
  it('reads the 400 of Google for a wrong key as key_refused', async () => {
    const { aiUnavailableReason } = await load();
    const message = '{"error":{"code":400,"details":[{"reason":"API_KEY_INVALID"}]}}';
    expect(aiUnavailableReason(new ApiError({ status: 400, message }))).toBe('key_refused');
    expect(aiUnavailableReason(new ApiError({ status: 400, message: 'bad request' }))).toBe(
      'error',
    );
  });

  it.each([undefined, null, 'text', new Error('socket closed')])(
    'gives error for %s',
    async (e) => {
      const { aiUnavailableReason } = await load();
      expect(aiUnavailableReason(e)).toBe('error');
    },
  );
});

describe('AIService without a working key', () => {
  it('throws no_key when no key is set, and invents nothing', async () => {
    const { aiService, aiUnavailableReason } = await load();
    expect(aiService.getCurrentProviderName()).toBeNull();
    expect(aiService.hasRealAIProvider()).toBe(false);
    const semantic = await aiService
      .performSemanticAnalysis('text', 'page_description')
      .catch((e) => e);
    expect(aiUnavailableReason(semantic)).toBe('no_key');
    const analysis = await aiService.analyzeContent('text').catch((e) => e);
    expect(aiUnavailableReason(analysis)).toBe('no_key');
  });

  it.each([
    [401, 'key_refused'],
    [429, 'limit_reached'],
  ])('keeps the reason of a Groq %i through the service', async (status, reason) => {
    const { aiService, factory, aiUnavailableReason } = await load({ GROQ_API_KEY: PLACEHOLDER });
    stubGroq(factory, () => Promise.reject(groqError(status)));
    const semantic = await aiService.performSemanticAnalysis('text').catch((e) => e);
    expect(aiUnavailableReason(semantic)).toBe(reason);
    // The second method used to answer with the mock here.
    const analysis = await aiService.analyzeContent('text').catch((e) => e);
    expect(aiUnavailableReason(analysis)).toBe(reason);
  });

  it('keeps the reason of a Gemini 429', async () => {
    const { aiService, factory, aiUnavailableReason } = await load({ GEMINI_API_KEY: PLACEHOLDER });
    stubGemini(factory, () => Promise.reject(new ApiError({ status: 429, message: 'quota' })));
    const error = await aiService.performSemanticAnalysis('text').catch((e) => e);
    expect(aiUnavailableReason(error)).toBe('limit_reached');
  });

  it('never puts a key in an error or a log', async () => {
    const key = 'gsk_fake-fake-fake-fake';
    const { aiService, factory } = await load({ GROQ_API_KEY: key });
    for (const [status, message] of [
      [401, 'Incorrect API key provided: gsk_fake*********fake.'],
      [500, `Bad header "Bearer ${key}"`],
    ] as const) {
      stubGroq(factory, () => Promise.reject(groqError(status, message)));
      const error = await aiService.performSemanticAnalysis('text').catch((e) => e);
      expect(error).toBeInstanceOf(Error);
      const { inspect } = await import('node:util');
      const seen = [error, ...vi.mocked(console.error).mock.calls.flat()].map((v) => inspect(v));
      expect(seen.join('\n')).not.toMatch(/gsk_|fake/);
    }
  });
});

describe('a key in the new Google format', () => {
  it('is removed from the message, also when only a part of it is there', async () => {
    const { toRequestError } = await load();
    const message = 'Request with key AQ.fake-fake-fake**** failed';
    const error = toRequestError('Google Gemini', 'other', new ApiError({ status: 500, message }));
    expect(error.message).toBe(
      'Google Gemini request failed (HTTP 500): Request with key [key] failed',
    );
  });
});

describe('which provider answers', () => {
  const jobConfig = { provider: 'groq' as const };

  it('uses Groq for the worker when Groq has a key', async () => {
    h.setting = { value: JSON.stringify({ provider: 'openai' }) };
    const { aiService } = await load({ GROQ_API_KEY: PLACEHOLDER, OPENAI_API_KEY: PLACEHOLDER });
    expect(aiService.getCurrentProviderName(jobConfig)).toBe('Groq');
    expect(aiService.getCurrentProviderName()).toBe('OpenAI GPT');
  });

  it('uses the provider from the settings when Groq has no key', async () => {
    h.setting = { value: JSON.stringify({ provider: 'gemini' }) };
    const { aiService } = await load({ OPENAI_API_KEY: PLACEHOLDER, GEMINI_API_KEY: PLACEHOLDER });
    expect(aiService.getCurrentProviderName(jobConfig)).toBe('Google Gemini');
  });

  it('uses the first provider with a key when the one from the settings has none', async () => {
    h.setting = { value: JSON.stringify({ provider: 'openai' }) };
    const { aiService } = await load({ GEMINI_API_KEY: PLACEHOLDER });
    expect(aiService.getCurrentProviderName(jobConfig)).toBe('Google Gemini');
  });

  it('ignores a stored mock setting outside tests', async () => {
    h.setting = { value: JSON.stringify({ provider: 'mock' }) };
    const none = await load({ NODE_ENV: 'production' });
    expect(none.aiService.getCurrentProviderName()).toBeNull();
    const groq = await load({ NODE_ENV: 'production', GROQ_API_KEY: PLACEHOLDER });
    expect(groq.aiService.getCurrentProviderName()).toBe('Groq');
  });
});
