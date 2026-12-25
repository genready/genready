import { describe, it, expect, vi } from 'vitest';
import { AnthropicProvider } from './anthropic';

const text = (value: string) => ({ type: 'text', text: value });

/** A provider whose network call answers with this. No test here reaches the real API. */
function make(answer: { content: unknown[]; stop_reason?: string }) {
  const provider = new AnthropicProvider('placeholder');
  const create = vi.fn(async (_request: Record<string, unknown>) => ({
    stop_reason: 'end_turn',
    ...answer,
  }));
  (provider as unknown as { client: unknown }).client = { messages: { create } };
  return { provider, create };
}

const ANALYSIS = JSON.stringify({ llm_inferred_site_type: 'Blog' });

describe('AnthropicProvider', () => {
  it.each([
    ['generateCustomAnalysis', 500],
    ['analyzeContent', 2000],
  ] as const)('%s sends what claude-haiku-5-5 accepts', async (method, maxTokens) => {
    const { provider, create } = make({ content: [text(ANALYSIS)] });
    if (method === 'analyzeContent') await provider.analyzeContent({ textContent: 'text' });
    else await provider.generateCustomAnalysis('text', '{{content}}');
    const request = create.mock.calls[0][0];
    expect(request).toMatchObject({
      model: 'claude-haiku-5-5',
      max_tokens: maxTokens,
      thinking: { type: 'disabled' },
    });
    for (const field of ['temperature', 'top_p', 'top_k'])
      expect(request).not.toHaveProperty(field);
  });

  it('finds the text by its type, not by its place', async () => {
    const { provider } = make({ content: [{ type: 'thinking', thinking: '' }, text('A shop.')] });
    expect(await provider.generateCustomAnalysis('text', '{{content}}')).toBe('A shop.');
  });

  it.each([
    ['a refusal', { content: [text('I can')], stop_reason: 'refusal' }],
    ['no text block', { content: [] }],
  ])('gives the reason error for %s', async (_name, answer) => {
    const { provider } = make(answer);
    await expect(provider.generateCustomAnalysis('text', '{{content}}')).rejects.toMatchObject({
      reason: 'error',
    });
  });
});
