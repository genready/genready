import { describe, expect, it } from 'vitest';
import { analyzeDensity } from '../services/densityService';

/** The suggestions come from the real analysis, so a new text cannot break the rule unseen. */
describe('calls to action in the Quick Wins', () => {
  it('are never quoted as sentences to rewrite', async () => {
    const { examples } = await analyzeDensity(
      [
        'Sign up today and see the difference for yourself.',
        'Many teams tell us that the work feels easier after a while.',
        'Start your free trial now and join our community.',
        'Get started with our product in a few minutes.',
      ].join(' '),
    );
    expect(examples?.weakSentences.map((s) => s.text)).toEqual([
      'Many teams tell us that the work feels easier after a while.',
    ]);
  });
});
