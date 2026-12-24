import { describe, it, expect, vi } from 'vitest';
import { AnthropicProvider } from './anthropic';
import { GeminiProvider } from './gemini';
import { GroqProvider } from './groq';
import { OpenAIProvider } from './openai';
import { stripCodeFence } from './base';
import type { BaseAIProvider } from './base';

const JSON_TEXT =
  '{"llm_inferred_site_type":"Blog","audience_tone_analysis":{"detected_tone":"formal"}}';
const FENCED = '```json\n' + JSON_TEXT + '\n```';
const FENCED_NO_LANG = '```\n' + JSON_TEXT + '\n```';
const FENCED_PADDED = '```JSON\r\n' + JSON_TEXT + '\r\n```  \n';

/**
 * Each provider gets a fake client that answers with `answer`. No test here
 * reaches a real API.
 */
const PROVIDERS: [string, (answer: string) => BaseAIProvider][] = [
  [
    'Groq',
    (answer) => {
      const provider = new GroqProvider('placeholder');
      const create = vi.fn(async () => ({ choices: [{ message: { content: answer } }] }));
      (provider as unknown as { client: unknown }).client = { chat: { completions: { create } } };
      return provider;
    },
  ],
  [
    'OpenAI',
    (answer) => {
      const provider = new OpenAIProvider('placeholder');
      const create = vi.fn(async () => ({ choices: [{ message: { content: answer } }] }));
      (provider as unknown as { client: unknown }).client = { chat: { completions: { create } } };
      return provider;
    },
  ],
  [
    'Anthropic',
    (answer) => {
      const provider = new AnthropicProvider('placeholder');
      const create = vi.fn(async () => ({
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: answer }],
      }));
      (provider as unknown as { client: unknown }).client = { messages: { create } };
      return provider;
    },
  ],
  [
    'Gemini',
    (answer) => {
      const provider = new GeminiProvider('placeholder');
      const generateContent = vi.fn(async () => ({ text: answer }));
      (provider as unknown as { client: unknown }).client = { models: { generateContent } };
      return provider;
    },
  ],
];

describe('stripCodeFence', () => {
  it.each([
    ['a json fence', FENCED, JSON_TEXT],
    ['a fence with no language', FENCED_NO_LANG, JSON_TEXT],
    ['an upper-case fence with padding after it', FENCED_PADDED, JSON_TEXT],
    ['white space around the block', '\n  ' + FENCED + '  \n\n', JSON_TEXT],
    ['the one-line form with json', '```json ' + JSON_TEXT + '```', JSON_TEXT],
    ['the one-line form with no language', '```' + JSON_TEXT + '```', JSON_TEXT],
    ['an empty block', '```json\n```', ''],
  ])('removes the fence: %s', (_name, input, expected) => {
    expect(stripCodeFence(input)).toBe(expected);
  });

  const CODE = 'const a = 1;';
  it.each([
    ['no fence', JSON_TEXT],
    ['plain text', 'A shop that sells tea.'],
    ['plain text with white space at the ends', '  A shop.\n'],
    ['an empty text', ''],
    ['a js fence', '```js\n' + CODE + '\n```'],
    ['a jsonc fence', '```jsonc\n' + JSON_TEXT + '\n```'],
    ['a json5 fence', '```json5\n' + JSON_TEXT + '\n```'],
    ['a fence with another language', '```python\nprint(1)\n```'],
    ['text before a last fence', 'Here is the answer:\n```json\n' + JSON_TEXT + '\n```'],
    ['text after a first fence', '```json\n' + JSON_TEXT + '\n```\nHope this helps.'],
    ['text only before the closing fence', 'Done.\n```'],
    ['text only after the opening fence', '```\nOne line of text.'],
    ['two blocks', '```json\n{"a":1}\n```\n```json\n{"b":2}\n```'],
    ['a fence in the middle', 'Use this:\n```js\n' + CODE + '\n```\nThen stop.'],
  ])('returns the text unchanged: %s', (_name, input) => {
    expect(stripCodeFence(input)).toBe(input);
  });
});

describe.each(PROVIDERS)('%s', (_name, make) => {
  describe('analyzeContent', () => {
    it.each([
      ['a fenced JSON answer', FENCED],
      ['an unfenced JSON answer', JSON_TEXT],
    ])('reads %s', async (_label, answer) => {
      const result = await make(answer).analyzeContent({ textContent: 'text' });
      expect(result.llm_inferred_site_type).toBe('Blog');
    });
  });

  describe('generateCustomAnalysis', () => {
    it('returns a fenced JSON answer without the fence', async () => {
      const text = await make(FENCED).generateCustomAnalysis('text', '{{content}}');
      expect(JSON.parse(text)).toMatchObject({
        audience_tone_analysis: { detected_tone: 'formal' },
      });
      expect(text).toBe(JSON_TEXT);
    });

    it('returns an unfenced JSON answer as it is', async () => {
      expect(await make(JSON_TEXT).generateCustomAnalysis('text', '{{content}}')).toBe(JSON_TEXT);
    });

    it('returns plain text as it is', async () => {
      const plain = 'A shop that sells tea.\nIt ships to 12 countries.';
      expect(await make(plain).generateCustomAnalysis('text', '{{content}}')).toBe(plain);
    });
  });
});
