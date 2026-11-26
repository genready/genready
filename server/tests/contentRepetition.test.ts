import { describe, it, expect } from 'vitest';
import {
  MATTR_WINDOW,
  diversityBands,
  duplicatePenalty,
  expectedTtr,
  relativeTtr,
  scoreContentRepetition,
  scoreVocabularyDiversity,
} from '@shared/contentRepetition';
import {
  analyzeDuplicateSentences,
  analyzeUniqueness,
  computeMattr,
  tokenizeWords,
} from '../services/textRepetitionService';

/** Build prose that cycles through a fixed vocabulary. */
function prose(words: number, vocabulary: number): string {
  const out: string[] = [];
  for (let i = 0; i < words; i++) out.push(`word${i % vocabulary}`);
  return out.join(' ');
}

/**
 * Build prose by drawing from a fixed vocabulary at random, which is how real
 * text behaves: the unique-word share falls off as the page gets longer, while
 * the diversity inside any given window stays put.
 */
function sampledProse(words: number, vocabulary: number, seed = 7): string {
  let state = seed;
  const next = () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
  const out: string[] = [];
  for (let i = 0; i < words; i++) out.push(`word${Math.floor(next() * vocabulary)}`);
  return out.join(' ');
}

describe('tokenizeWords', () => {
  it('strips punctuation so one word is not counted as several types', () => {
    const tokens = tokenizeWords('AI, (AI) "AI" AI. ai!');
    expect(tokens).toEqual(['ai', 'ai', 'ai', 'ai', 'ai']);
    expect(new Set(tokens).size).toBe(1);
  });

  it('keeps internal apostrophes and hyphens', () => {
    expect(tokenizeWords("don't state-of-the-art")).toEqual(["don't", 'state-of-the-art']);
  });

  it('keeps non-Latin scripts', () => {
    expect(tokenizeWords('данни за агенти')).toEqual(['данни', 'за', 'агенти']);
  });
});

describe('computeMattr', () => {
  it('returns null when there is less than one full window', () => {
    expect(computeMattr(tokenizeWords(prose(MATTR_WINDOW - 1, 50)))).toBeNull();
  });

  it('is close to 1 for text that never repeats a word', () => {
    const tokens = Array.from({ length: 500 }, (_, i) => `w${i}`);
    expect(computeMattr(tokens)!).toBeCloseTo(1, 5);
  });

  it('reflects the window vocabulary, not the document vocabulary', () => {
    // 20 words cycling forever: every 100-word window holds 20 distinct words.
    expect(computeMattr(tokenizeWords(prose(1000, 20)))!).toBeCloseTo(0.2, 5);
  });

  it('does not decay as the same style of text gets longer', () => {
    const short = computeMattr(tokenizeWords(prose(300, 80)))!;
    const long = computeMattr(tokenizeWords(prose(4000, 80)))!;
    expect(Math.abs(short - long)).toBeLessThan(0.02);
  });
});

describe('scoreVocabularyDiversity', () => {
  it('does not punish a long page for being long', () => {
    // Identical writing style, very different lengths.
    const shortPage = analyzeUniqueness(sampledProse(400, 300));
    const longPage = analyzeUniqueness(sampledProse(4000, 300));
    // The plain unique-word share collapses with length...
    expect(shortPage.ttr!).toBeGreaterThan(longPage.ttr! + 0.3);
    // ...but the score, which is what the report shows, holds steady.
    const delta = Math.abs(
      scoreVocabularyDiversity(shortPage) - scoreVocabularyDiversity(longPage),
    );
    expect(delta).toBeLessThan(1);
  });

  it('scores varied wording above recycled wording', () => {
    const varied = scoreVocabularyDiversity(analyzeUniqueness(prose(1000, 800)));
    const recycled = scoreVocabularyDiversity(analyzeUniqueness(prose(1000, 45)));
    expect(varied).toBeGreaterThan(8);
    expect(recycled).toBeLessThan(3);
  });

  it('passes a page whose wording is varied at a typical rate', () => {
    // ~70% of words distinct in any window — the median real page.
    const signals = analyzeUniqueness(prose(1200, 340));
    expect(signals.mattr!).toBeGreaterThan(0.65);
    expect(scoreVocabularyDiversity(signals)).toBeGreaterThanOrEqual(6);
  });

  it('stays neutral when there is too little text to judge', () => {
    expect(scoreVocabularyDiversity(analyzeUniqueness('Three words only'))).toBe(5);
  });

  it('falls back to length-corrected TTR for reports with no MATTR', () => {
    // A pre-MATTR report: only token counts were recorded.
    const typical = { uniqueTokens: 540, totalTokens: 1000 };
    const poor = { uniqueTokens: 300, totalTokens: 1000 };
    expect(scoreVocabularyDiversity(typical)).toBeGreaterThan(scoreVocabularyDiversity(poor));
    expect(scoreVocabularyDiversity(poor)).toBeLessThan(4);
  });

  it('length-corrects the fallback so equivalent pages of different lengths agree', () => {
    const shortPage = { totalTokens: 300, uniqueTokens: Math.round(300 * expectedTtr(300)) };
    const longPage = { totalTokens: 3000, uniqueTokens: Math.round(3000 * expectedTtr(3000)) };
    expect(relativeTtr(shortPage.uniqueTokens, shortPage.totalTokens)!).toBeCloseTo(1, 1);
    expect(
      Math.abs(scoreVocabularyDiversity(shortPage) - scoreVocabularyDiversity(longPage)),
    ).toBeLessThan(0.5);
  });
});

describe('analyzeDuplicateSentences', () => {
  const distinct = [
    'Perplexity cites pages that answer a question directly and early.',
    'Structured markup gives crawlers an explicit map of the page.',
    'Agents follow links that resolve without a JavaScript round trip.',
    'Publishing a changelog gives models a reason to revisit the domain.',
  ].join(' ');

  it('finds no duplicates in text that says something new each sentence', () => {
    const result = analyzeDuplicateSentences(distinct);
    expect(result.duplicatePct).toBe(0);
    expect(result.pairs).toHaveLength(0);
  });

  it('flags a sentence restated near-verbatim', () => {
    const repeated =
      distinct + ' Perplexity cites pages that answer a question directly and early.';
    const result = analyzeDuplicateSentences(repeated);
    expect(result.duplicateSentences).toBe(1);
    expect(result.pairs?.[0]?.similarity).toBeGreaterThan(0.9);
  });

  it('counts only the excess copies, not every member of a repeated group', () => {
    const line = 'Book a free consultation with our team today.';
    const result = analyzeDuplicateSentences([distinct, line, line, line].join(' '));
    // Three identical lines are two repetitions, not three.
    expect(result.duplicateSentences).toBe(2);
  });

  it('reports an error rather than a score when there are too few sentences', () => {
    const result = analyzeDuplicateSentences('One short sentence that stands entirely alone.');
    expect(result.error).toBeTruthy();
    expect(result.duplicatePct).toBe(0);
  });
});

describe('duplicatePenalty', () => {
  it('is zero for a page with no repeated sentences', () => {
    expect(duplicatePenalty(0)).toBe(0);
  });

  it('grows with the share of repeated sentences and caps at 4', () => {
    expect(duplicatePenalty(10)).toBe(1);
    expect(duplicatePenalty(25)).toBe(2.5);
    expect(duplicatePenalty(90)).toBe(4);
  });
});

describe('scoreContentRepetition', () => {
  it('subtracts the duplicate penalty from the diversity score', () => {
    const signals = analyzeUniqueness(prose(1200, 900));
    const clean = scoreContentRepetition(signals, { duplicatePct: 0, totalSentences: 40 });
    const duplicated = scoreContentRepetition(signals, { duplicatePct: 20, totalSentences: 40 });
    expect(clean - duplicated).toBeCloseTo(2, 5);
  });

  it('ignores duplicate data that failed to compute', () => {
    const signals = analyzeUniqueness(prose(1200, 900));
    expect(scoreContentRepetition(signals, { duplicatePct: 50, error: 'too few sentences' })).toBe(
      scoreContentRepetition(signals, undefined),
    );
  });

  it('never leaves the 1-10 range', () => {
    const bad = analyzeUniqueness(prose(1200, 12));
    expect(scoreContentRepetition(bad, { duplicatePct: 100, totalSentences: 40 })).toBe(1);
    const good = analyzeUniqueness(prose(1200, 1180));
    expect(scoreContentRepetition(good, { duplicatePct: 0, totalSentences: 40 })).toBe(10);
  });
});

describe('short pages', () => {
  it('does not jump from neutral to a hard fail as text crosses the minimum', () => {
    const justUnder = analyzeUniqueness(prose(39, 20));
    const justOver = analyzeUniqueness(prose(42, 21));
    expect(scoreVocabularyDiversity(justUnder)).toBe(5);
    expect(Math.abs(scoreVocabularyDiversity(justOver) - 5)).toBeLessThan(0.5);
  });

  it('lets the measurement stand once there is enough text', () => {
    const repetitive = prose(400, 45);
    expect(scoreVocabularyDiversity(analyzeUniqueness(repetitive))).toBeLessThan(3);
  });
});

describe('diversityBands', () => {
  const longPage = analyzeUniqueness(sampledProse(1200, 400));

  it('marks the thresholds the scorer actually uses', () => {
    const { failBelow, passAbove } = diversityBands(longPage, undefined);
    // Just under the fail line must fail, just over must not; same at the pass line.
    const at = (pct: number) =>
      scoreContentRepetition({ ...longPage, mattr: pct / 100 }, undefined);
    expect(at(failBelow - 0.5)).toBeLessThan(4);
    expect(at(failBelow + 0.5)).toBeGreaterThanOrEqual(4);
    expect(at(passAbove! - 0.5)).toBeLessThan(8);
    expect(at(passAbove! + 0.5)).toBeGreaterThanOrEqual(8);
  });

  it('raises the bar when duplicate sentences cost the page points', () => {
    const clean = diversityBands(longPage, { duplicatePct: 0, totalSentences: 40 });
    const duplicated = diversityBands(longPage, { duplicatePct: 20, totalSentences: 40 });
    expect(duplicated.passAbove!).toBeGreaterThan(clean.passAbove!);
  });

  it('reports no pass band on a page too short to earn one', () => {
    // Under ~106 words the score is pulled toward neutral hard enough that even
    // perfect diversity cannot reach a pass, and the card must not imply otherwise.
    const shortPage = analyzeUniqueness(sampledProse(80, 70));
    const bands = diversityBands(shortPage, undefined);
    expect(bands.passAbove).toBeNull();
    // It can still fail on wording, so the red band is a real threshold, not 0.
    expect(bands.failBelow).toBeGreaterThan(0);
    expect(bands.failBelow).toBeLessThan(100);
  });

  it('marks the whole range as failing when nothing can rescue the page', () => {
    // Short page carrying a heavy duplicate penalty: even perfect wording stays
    // under 4, so the bar must be entirely red rather than entirely amber.
    const shortPage = analyzeUniqueness(sampledProse(70, 40));
    const bands = diversityBands(shortPage, { duplicatePct: 30, totalSentences: 8 });
    expect(bands.failBelow).toBe(100);
    expect(bands.passAbove).toBeNull();
  });

  it('returns nothing to draw when there are no signals', () => {
    expect(diversityBands(undefined, undefined)).toEqual({ failBelow: 0, passAbove: null });
  });
});
