import { describe, it, expect } from 'vitest';
import { calculateDetailedContentScore } from './scoring';

const report = (page_language?: string) =>
  ({
    url: 'https://fr.example.org/article',
    deterministicData: {
      page_language,
      density_signals: { entityScore: 9, fluffScore: 10, totalTokens: 900 },
      ai_text_signals: { score: 9.6 },
      enhanced_schema_analysis: { likelyPageType: 'Article' },
    },
  }) as any;

// ACC-11: a French article scored a clean 10 on Filler Words and AI Text,
// because the English word lists found nothing to flag.
describe('English-only metrics', () => {
  it('leaves Filler Words and AI Text out on a French page', () => {
    const fr = calculateDetailedContentScore(report('fr')) as any;
    expect(fr.breakdown['Filler Words']).toBeUndefined();
    expect(fr.breakdown['AI Text']).toBeUndefined();
  });

  it('keeps them on English and undeclared pages', () => {
    for (const lang of ['en', undefined]) {
      const r = calculateDetailedContentScore(report(lang)) as any;
      expect(r.breakdown['Filler Words']).toBe(10);
      expect(r.breakdown['AI Text']).toBeCloseTo(9.6);
    }
  });
});
