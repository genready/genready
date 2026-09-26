import { describe, expect, it } from 'vitest';
import { generateContentItems } from './fixChecklist';

// Content Repetition is tier 3, whose severity matrix has no entry for an
// "okay" score (above 6). Before the fix, a score between 6 and 7.5 passed the
// rounded "< 8" gate but got a null severity, which the domain issues list
// showed as a passing check and the expanded card crashed on.
function repetitionItems(score: number) {
  return generateContentItems({ deterministicData: {} }, {
    breakdown: { 'Content Repetition': score },
  } as any).filter((i) => i.metric === 'Content Repetition');
}

describe('Content Repetition checklist item', () => {
  it.each([6.5, 7, 7.4])('is not an issue at %s/10', (score) => {
    expect(repetitionItems(score)).toEqual([]);
  });

  it.each([
    [2, 'medium'],
    [5, 'low'],
    [6, 'low'],
  ])('at %s/10 is reported as %s', (score, severity) => {
    const items = repetitionItems(score);
    expect(items).toHaveLength(1);
    expect(items[0].severity).toBe(severity);
  });

  it('never emits an item without a severity', () => {
    for (let s = 0; s <= 10; s += 0.1) {
      for (const item of repetitionItems(s)) expect(item.severity).toBeTruthy();
    }
  });
});

describe('Content Repetition problem text', () => {
  it('reads as a sentence, starting with a capital', () => {
    const [item] = generateContentItems(
      { deterministicData: { uniqueness_signals: { uniqueTokens: 55, totalTokens: 100 } } },
      { breakdown: { 'Content Repetition': 4 } } as any,
    ).filter((i) => i.metric === 'Content Repetition');
    expect(item.problem).toBe('Only 55% of the words are distinct.');
  });
});
