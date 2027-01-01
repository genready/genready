import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { calculateVectorConsensus } from './embeddingService';

/** The texts of the last request to the embedding provider. */
let sent: string[] = [];

beforeEach(() => {
  sent = [];
  vi.stubEnv('OPENROUTER_API_KEY', 'test-key');
  vi.stubGlobal('fetch', async (_url: string, options: { body: string }) => {
    sent = JSON.parse(options.body).input;
    return Response.json({ data: sent.map(() => ({ embedding: [1, 0] })) });
  });
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const longest = (): number => Math.max(...sent.map((text) => text.length));

describe('the texts for the embedding model', () => {
  it('splits a long text without the end of a sentence between words', async () => {
    const words = Array.from({ length: 1500 }, (_, i) => `word${i}`);

    const result = await calculateVectorConsensus('Title', '', words.join(' '));

    expect(longest()).toBeLessThanOrEqual(2000);
    expect(sent.slice(1).join(' ').split(' ')).toEqual(words);
    expect(result.score).toBe(10);
  });

  it('splits a long text without spaces', async () => {
    const text = '\u6f22\u5b57'.repeat(2500);

    await calculateVectorConsensus('Title', '', text);

    expect(longest()).toBeLessThanOrEqual(2000);
    expect(sent.slice(1).join('')).toBe(text);
  });

  it('splits a long sentence between two short ones', async () => {
    const long = `${'menu item '.repeat(400).trim()}. `;

    await calculateVectorConsensus('Title', '', `First sentence. ${long}Last sentence.`);

    expect(longest()).toBeLessThanOrEqual(2000);
    expect(sent.slice(1).join(' ')).toContain('Last sentence.');
  });

  it('limits a very long title', async () => {
    await calculateVectorConsensus('title '.repeat(2000), '', 'A short text. '.repeat(20));

    expect(longest()).toBeLessThanOrEqual(2000);
  });

  it('does not change a normal text', async () => {
    const paragraph =
      'This paragraph has more than eighty characters, so it stays one text of its own here.';

    await calculateVectorConsensus('Title', 'Heading', `${paragraph}\n\n${paragraph}`);

    expect(sent).toEqual(['Title. Heading', paragraph, paragraph]);
  });
});
