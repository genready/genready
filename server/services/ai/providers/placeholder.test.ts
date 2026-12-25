import { describe, it, expect, vi } from 'vitest';
import { AnthropicProvider } from './anthropic';
import { GeminiProvider } from './gemini';
import { GroqProvider } from './groq';
import { OpenAIProvider } from './openai';
import type { BaseAIProvider } from './base';

/**
 * Each provider gets a fake client that records what it is asked to send. No
 * test here reaches a real API.
 */
function chat(provider: BaseAIProvider) {
  const create = vi.fn(async (_request: Record<string, unknown>) => ({
    choices: [{ message: { content: 'ok' } }],
  }));
  (provider as unknown as { client: unknown }).client = { chat: { completions: { create } } };
  return () => {
    const messages = create.mock.calls[0][0].messages as { role: string; content: string }[];
    return messages.find((m) => m.role === 'user')!.content;
  };
}

const PROVIDERS: [string, () => { provider: BaseAIProvider; sent: () => string }][] = [
  [
    'Groq',
    () => {
      const provider = new GroqProvider('placeholder');
      return { provider, sent: chat(provider) };
    },
  ],
  [
    'OpenAI',
    () => {
      const provider = new OpenAIProvider('placeholder');
      return { provider, sent: chat(provider) };
    },
  ],
  [
    'Anthropic',
    () => {
      const provider = new AnthropicProvider('placeholder');
      const create = vi.fn(async (_request: Record<string, unknown>) => ({
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: 'ok' }],
      }));
      (provider as unknown as { client: unknown }).client = { messages: { create } };
      return {
        provider,
        sent: () => (create.mock.calls[0][0].messages as { content: string }[])[0].content,
      };
    },
  ],
  [
    'Gemini',
    () => {
      const provider = new GeminiProvider('placeholder');
      const generateContent = vi.fn(async (_request: Record<string, unknown>) => ({ text: 'ok' }));
      (provider as unknown as { client: unknown }).client = { models: { generateContent } };
      return {
        provider,
        sent: () =>
          (generateContent.mock.calls[0][0].contents as { parts: { text: string }[] }[])[0].parts[0]
            .text,
      };
    },
  ],
];

// In a replacement string, `$&`, `$'` and "$`" are patterns, `$$` is one `$`.
const PAGE = "Price: $& and $' and $` and $$5, $1 off";

describe.each(PROVIDERS)('%s generateCustomAnalysis', (_name, make) => {
  it('puts the page text into the prompt as it is', async () => {
    const { provider, sent } = make();
    await provider.generateCustomAnalysis(PAGE, 'Summarize.\n\nContent:\n{{content}}\n\nEnd.');
    expect(sent()).toBe(`Summarize.\n\nContent:\n${PAGE}\n\nEnd.`);
  });
});
