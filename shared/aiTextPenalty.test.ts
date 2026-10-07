import { describe, it, expect } from 'vitest';
import { calculateDetailedContentScore, AI_TEXT_MULTIPLIER_CURVE } from './scoring';

const keeps = (score: number) => {
  const curve = AI_TEXT_MULTIPLIER_CURVE;
  for (let i = 1; i < curve.length; i++) {
    const [x0, y0] = curve[i - 1];
    const [x1, y1] = curve[i];
    if (score <= x1) return y0 + ((score - x0) / (x1 - x0)) * (y1 - y0);
  }
  return 1;
};

// Kris, 2026-10-07: a slightly smaller penalty than before, which grows when
// there are many AI-style signals.
describe('AI Text penalty curve', () => {
  it('costs nothing without signals and little with a few', () => {
    expect(keeps(8)).toBe(1);
    expect(keeps(7)).toBeGreaterThanOrEqual(0.99);
    expect(keeps(5)).toBeGreaterThanOrEqual(0.95);
  });

  it('is smaller than before wherever only some signals agree', () => {
    const before: [number, number][] = [
      [3, 0.75],
      [5, 0.9],
      [7, 0.98],
    ];
    for (const [score, old] of before) expect(keeps(score)).toBeGreaterThan(old);
  });

  it('climbs steeply when many signal families agree', () => {
    // A score below 5 needs 3 or more families to trigger.
    const fewToSome = keeps(7) - keeps(5);
    const someToMany = keeps(5) - keeps(3);
    const manyToMost = keeps(3) - keeps(1);
    expect(someToMany).toBeGreaterThan(fewToSome);
    expect(manyToMost).toBeGreaterThan(someToMany);
    expect(keeps(1)).toBe(0.55);
  });
});

const page = (page_language: string | undefined, aiScore: number) =>
  ({
    url: 'https://example.org/article',
    deterministicData: {
      page_language,
      density_signals: { entityScore: 9, fluffScore: 10, totalTokens: 900 },
      ai_text_signals: { score: aiScore },
      enhanced_schema_analysis: { likelyPageType: 'Article' },
    },
  }) as any;

describe('AI Text penalty and page language', () => {
  it('applies to English pages', () => {
    const r = calculateDetailedContentScore(page('en', 2));
    expect(r.modifiers.aiText).toBeLessThan(0);
  });

  // PR #104 left AI Text out of a French page's breakdown, but the penalty
  // multiplier still read the English-only signals and cut the score.
  it('never applies to a page in another language', () => {
    const r = calculateDetailedContentScore(page('fr', 2));
    expect(r.modifiers.aiText).toBe(0);
  });
});
