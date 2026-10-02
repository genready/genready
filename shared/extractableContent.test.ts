import { describe, it, expect } from 'vitest';
import { extractableContentDeduction, extractableContentPercent } from './extractableContent';

describe('extractableContentPercent', () => {
  it('is the share of the main text that the extractor keeps, rounded', () => {
    // hdrobots.com/best-ai-meeting-assistants-in-2026: 115 of 1,303 words.
    expect(extractableContentPercent(115, 1303)).toBe(9);
  });

  it('caps at 100 when the extractor returns more than the main text', () => {
    expect(extractableContentPercent(2000, 1800)).toBe(100);
  });

  it('is null when the main text is too short to judge', () => {
    expect(extractableContentPercent(50, 99)).toBeNull();
  });

  it('is 0 when the extractor keeps nothing', () => {
    expect(extractableContentPercent(0, 500)).toBe(0);
  });
});

describe('extractableContentDeduction', () => {
  it('takes up to 10 crawlability points, scaling down to nothing at 20%', () => {
    expect(extractableContentDeduction(0)).toBe(10);
    expect(extractableContentDeduction(10)).toBe(5);
    expect(extractableContentDeduction(19)).toBe(0.5);
  });

  it('takes nothing at or above 20%, or when not measured', () => {
    expect(extractableContentDeduction(20)).toBe(0);
    expect(extractableContentDeduction(85)).toBe(0);
    expect(extractableContentDeduction(null)).toBe(0);
  });
});
