import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { analyzeDensity } from '../services/densityService';
import { analyzeAnaphora } from '../services/anaphoraService';
import { computeContentSignals } from '../workers/analysis/contentSignals';
import { MAX_NLP_TEXT, nlpChunks } from '../utils/nlpText';

// Security audit run-3 batch 2: the NLP library (compromise) costs about
// matches x document size. 30 KB of "one one one ..." on a scanned page held
// the shared event loop for 10 s, and page text can reach 5 MB.
const BUDGET_MS = 8_000; // before the fix: minutes on 200 KB; wide for slow CI runners
const SIZE = 200_000;
const hostile = ['one ', 'he ', ', ', '1 ', '# ', 'a. '];
const timed = async (fn: () => unknown): Promise<number> => {
  const start = performance.now();
  await fn();
  return performance.now() - start;
};

describe('NLP passes are bounded on hostile page text', () => {
  it.each(hostile)(
    '%j',
    async (seed) => {
      const text = seed.repeat(SIZE / seed.length);
      expect(await timed(() => analyzeDensity(text))).toBeLessThan(BUDGET_MS);
      expect(await timed(() => analyzeAnaphora(text))).toBeLessThan(BUDGET_MS);
      expect(
        await timed(() =>
          computeContentSignals(text, '<p>x</p>', 'https://example.test/', undefined),
        ),
      ).toBeLessThan(BUDGET_MS * 2);
    },
    40_000,
  ); // three passes in one test: CI runners are 2 to 7 times slower than the host
});

describe('word counts on long pages', () => {
  it('counts every word of the page, not only the text the NLP reads', async () => {
    // Link and table densities divide full-page counts by totalTokens.
    const text = 'Acme sells red bikes in Paris. '.repeat(4_000); // 24,000 words, 124 KB
    const density = await analyzeDensity(text);
    expect(density.totalTokens).toBe(24_000);
    expect(density.entityRatio).toBeGreaterThan(0);
  });
});

describe('a long text', () => {
  it('lets other work run between its chunks', async () => {
    let turns = 0;
    const timer = setInterval(() => turns++, 0);
    await analyzeDensity('Acme sells red bikes in Paris and 12 other cities. '.repeat(1_000));
    clearInterval(timer);
    expect(turns).toBeGreaterThan(1);
  });
});

describe('nlpChunks', () => {
  it('covers the text up to the cap, in order, cut at sentence ends', () => {
    const sentence = 'Acme Corp grew 40% in 2025. ';
    const text = sentence.repeat(MAX_NLP_TEXT / sentence.length + 100);
    const docs = nlpChunks(text);
    const joined = docs.map((d) => d.text('text')).join('');
    expect(joined.length).toBeLessThanOrEqual(MAX_NLP_TEXT);
    expect(joined.length).toBeGreaterThan(MAX_NLP_TEXT - 2_000);
    expect(docs.every((d) => d.text().trim().endsWith('.'))).toBe(true);
  });

  it('cuts text with no sentence ends too', () => {
    expect(nlpChunks('word '.repeat(5_000)).length).toBeGreaterThan(5);
  });

  it('gives the same entities as one parse on a normal page', async () => {
    const text =
      'Apple opened a store in Paris. Tim Cook said sales rose 12% in 2025.\n' +
      'The company hired 300 people. Google and Microsoft did not comment.';
    expect((await analyzeDensity(text)).entityCount).toBeGreaterThan(5);
    const nouns = nlpChunks(text).flatMap((d) => d.nouns().out('array'));
    expect(nouns.join(' ')).toMatch(/Apple.*Paris.*Tim Cook/);
  });
});

describe('page text reaches compromise only through nlpChunks', () => {
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return name === 'tests' ? [] : files(path);
      return path.endsWith('.ts') && !path.endsWith('.test.ts') ? [path] : [];
    });

  it('has no direct nlp( call outside nlpText.ts', () => {
    const offenders = files(join(__dirname, '..')).filter(
      (path) => !path.endsWith('nlpText.ts') && /(?<![\w.])nlp\(/.test(readFileSync(path, 'utf8')),
    );
    expect(offenders).toEqual([]);
  });
});
