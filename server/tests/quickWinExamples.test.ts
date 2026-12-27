import { describe, it, expect } from 'vitest';
import {
  CALL_TO_ACTION_SUGGESTION,
  pickQuickWinExamples,
  quote,
} from '../services/quickWinExamples';
import type { SentenceDensityItem } from '../services/densityService';

const s = (text: string, over: Partial<SentenceDensityItem> = {}): SentenceDensityItem => ({
  text,
  density: 0.1,
  class: 'low',
  entities: [],
  fillerWords: [],
  claimScore: 0.3,
  ...over,
});

describe('pickQuickWinExamples', () => {
  it('keeps the weakest sentences that have a suggestion, weakest first', () => {
    const ex = pickQuickWinExamples([
      s('We help teams work smarter every single day.', {
        suggestion: 'Add a specific name, number, or data point',
        claimScore: 0.1,
      }),
      s('Acme cut costs by 31% in 2025 across 12 sites.', {
        class: 'high',
        suggestion: 'x',
        claimScore: 0.9,
      }),
      s('Our platform might possibly improve your results somewhat.', {
        suggestion: 'Too vague, remove "might" and add a concrete fact',
        claimScore: 0.05,
      }),
      s('Short one.', { suggestion: 'Add a specific name, number, or data point', claimScore: 0 }),
      s('No suggestion here for this sentence at all.', { claimScore: 0 }),
    ]);
    expect(ex.weakSentences.map((w) => w.text)).toEqual([
      'Our platform might possibly improve your results somewhat.',
      'We help teams work smarter every single day.',
    ]);
    expect(ex.weakSentences[0].suggestion).toContain('remove "might"');
  });

  it('skips interface text and calls to action', () => {
    const ex = pickQuickWinExamples([
      s('Something went wrong while submitting the form.', {
        suggestion: 'Add a specific name, number, or data point',
        claimScore: 0,
      }),
      s('We use cookies to improve your experience on our site.', {
        suggestion: 'Add a specific name, number, or data point',
        claimScore: 0,
      }),
      s('Sign up today and see the difference for yourself.', {
        suggestion: CALL_TO_ACTION_SUGGESTION,
        claimScore: 0,
      }),
      s('Our platform helps teams work better together every day.', {
        suggestion: 'Add a specific name, number, or data point',
        claimScore: 0.2,
      }),
    ]);
    expect(ex.weakSentences.map((w) => w.text)).toEqual([
      'Our platform helps teams work better together every day.',
    ]);
  });

  it('finds a time-bound sentence that has no date', () => {
    const ex = pickQuickWinExamples([
      s('We recently launched a new pricing model in March 2026.'),
      s('Our tool currently supports the most popular frameworks.'),
    ]);
    expect(ex.undatedTimeSentence).toBe('Our tool currently supports the most popular frameworks.');
  });

  it('picks the strongest claim that carries a figure', () => {
    const ex = pickQuickWinExamples([
      s('Teams using Acme ship 40% faster than before.', {
        claimScore: 0.7,
        entityBreakdown: { names: ['Acme'], stats: ['40%'], numbers: [], terms: [] },
      }),
      s('Acme is loved by developers around the world.', { claimScore: 0.8 }),
    ]);
    expect(ex.topClaimSentence).toBe('Teams using Acme ship 40% faster than before.');
  });

  it('gives nothing to quote for an empty page', () => {
    expect(pickQuickWinExamples([])).toEqual({
      weakSentences: [],
      undatedTimeSentence: undefined,
      topClaimSentence: undefined,
    });
  });
});

describe('quote', () => {
  it('quotes a short sentence whole', () => {
    expect(quote('  We help   teams. ')).toBe('"We help teams."');
  });

  it('cuts a long sentence at a word boundary', () => {
    const q = quote('word '.repeat(60), 50);
    expect(q.length).toBeLessThanOrEqual(55);
    expect(q.endsWith('..."')).toBe(true);
    expect(q).not.toMatch(/wor\.\.\./);
  });
});
