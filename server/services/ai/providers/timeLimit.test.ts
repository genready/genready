import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnthropicProvider } from './anthropic';
import { AI_TIMEOUT_MS } from './base';
import { GeminiProvider } from './gemini';
import { GroqProvider } from './groq';
import { OpenAIProvider } from './openai';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// A scan keeps its place, and the tree of its page, until the AI answers.
describe('a request to an AI provider', () => {
  it.each([
    ['OpenAI', () => new OpenAIProvider('placeholder')],
    ['Anthropic', () => new AnthropicProvider('placeholder')],
    ['Groq', () => new GroqProvider('placeholder')],
  ])('has a time limit: %s', (_, make) => {
    const { client } = make() as unknown as { client: { timeout: number } };
    expect(client.timeout).toBe(AI_TIMEOUT_MS);
  });

  it('ends at the time limit: Gemini', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      (_url: string, { signal }: RequestInit) =>
        new Promise((_resolve, reject) =>
          signal?.addEventListener('abort', () => reject(new Error('aborted'))),
        ),
    );
    let reason: unknown;
    void new GeminiProvider('placeholder')
      .generateCustomAnalysis('text', '{{content}}')
      .catch((error) => (reason = error));
    await vi.advanceTimersByTimeAsync(AI_TIMEOUT_MS - 1_000);
    expect(reason).toBeUndefined();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(reason).toMatchObject({ reason: 'error' });
  });
});
