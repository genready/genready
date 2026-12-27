import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/** Any text counts as a key. No test calls a real API. */
const PLACEHOLDER = 'placeholder';
const KEY_NAMES = ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GROQ_API_KEY'];

/** The factory reads the environment when it is made, so each test makes a new one. */
async function makeFactory(env: Record<string, string> = {}) {
  vi.resetModules();
  for (const name of [...KEY_NAMES, 'GEMINI_MODEL']) vi.stubEnv(name, undefined);
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  const { AIProviderFactory } = await import('./factory');
  return AIProviderFactory.getInstance();
}

const modelOf = (provider: unknown): string => (provider as { model: string }).model;

describe('AIProviderFactory', () => {
  beforeEach(() => vi.unstubAllEnvs());
  afterEach(() => vi.unstubAllEnvs());

  it('has no provider when no key is set', async () => {
    const factory = await makeFactory();
    expect(factory.getBestAvailableProvider()).toBeNull();
    expect(factory.autoConfigureBestProvider()).toBeNull();
    expect(factory.getCurrentProvider()).toBeNull();
    expect(factory.getConfig()).toBeNull();
  });

  it.each([
    ['OPENAI_API_KEY', 'openai'],
    ['ANTHROPIC_API_KEY', 'anthropic'],
    ['GEMINI_API_KEY', 'gemini'],
    ['GROQ_API_KEY', 'groq'],
  ])('picks the provider of the only key that is set: %s', async (name, type) => {
    const factory = await makeFactory({ [name]: PLACEHOLDER });
    expect(factory.autoConfigureBestProvider()).toBe(type);
    const configured = factory.getAvailableProviders().filter((p) => p.configured);
    expect(configured.map((p) => p.type).filter((t) => t !== 'mock')).toEqual([type]);
  });

  it.each(KEY_NAMES)('counts a key of spaces as missing: %s', async (name) => {
    const factory = await makeFactory({ [name]: '   ' });
    expect(factory.getBestAvailableProvider()).toBeNull();
  });

  it('keeps the Groq model of today', async () => {
    const factory = await makeFactory({ GROQ_API_KEY: PLACEHOLDER });
    expect(modelOf(factory.getBestAvailableProvider())).toBe('openai/gpt-oss-20b');
  });

  it('uses gemini-3.5-flash-lite, and GEMINI_MODEL overrides it', async () => {
    const byDefault = await makeFactory({ GEMINI_API_KEY: PLACEHOLDER });
    expect(modelOf(byDefault.getBestAvailableProvider())).toBe('gemini-3.5-flash-lite');
    const chosen = await makeFactory({ GEMINI_API_KEY: PLACEHOLDER, GEMINI_MODEL: 'other-model' });
    expect(modelOf(chosen.getBestAvailableProvider())).toBe('other-model');
  });

  describe('the mock', () => {
    it('can be picked by name in a test', async () => {
      const factory = await makeFactory();
      factory.setConfig({ provider: 'mock' });
      expect(factory.getCurrentProvider()?.name).toBe('Mock AI Provider');
    });

    it.each(['production', 'development'])('does not exist in %s', async (nodeEnv) => {
      const factory = await makeFactory({ NODE_ENV: nodeEnv });
      expect(factory.getProvider('mock')).toBeUndefined();
      expect(factory.getAvailableProviders().map((p) => p.type)).not.toContain('mock');
      expect(() => factory.setConfig({ provider: 'mock' })).toThrow('Unknown provider');
      expect(factory.getBestAvailableProvider()).toBeNull();
    });
  });
});
