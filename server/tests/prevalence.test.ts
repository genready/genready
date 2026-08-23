import { describe, it, expect } from 'vitest';
import { wilsonInterval, estimatePrevalence } from '../services/prevalence';

describe('wilsonInterval', () => {
  it('matches published values for 12 of 12', () => {
    const { lower, upper } = wilsonInterval(12, 12);
    expect(lower).toBeCloseTo(0.7575, 3);
    expect(upper).toBe(1);
  });

  it('matches published values for 11 of 12', () => {
    const { lower, upper } = wilsonInterval(11, 12);
    expect(lower).toBeCloseTo(0.6461, 3);
    expect(upper).toBeCloseTo(0.9852, 3);
  });

  it('does not collapse to zero width at p = 0', () => {
    const { lower, upper } = wilsonInterval(0, 3);
    expect(lower).toBe(0);
    expect(upper).toBeGreaterThan(0.5);
  });

  it('returns the full range for n = 0', () => {
    expect(wilsonInterval(0, 0)).toEqual({ lower: 0, upper: 1 });
  });
});

describe('estimatePrevalence', () => {
  it('tiers 12 of 12 on a large section as high confidence', () => {
    const p = estimatePrevalence(12, 12, 1240);
    expect(p.confidence).toBe('high');
    expect(p.estimatedCount).toBe(1240);
  });

  it('tiers 11 of 12 as medium confidence', () => {
    const p = estimatePrevalence(11, 12, 3400);
    expect(p.confidence).toBe('medium');
    expect(p.estimatedCount).toBe(3117);
  });

  it('tiers a tiny unanimous sample as low confidence', () => {
    expect(estimatePrevalence(2, 2, 900).confidence).toBe('low');
  });

  it('reports exact counts when the whole section was sampled', () => {
    const p = estimatePrevalence(3, 11, 11);
    expect(p.confidence).toBe('exact');
    expect(p.estimatedCount).toBe(3);
    expect(p.lowerCount).toBe(3);
    expect(p.upperCount).toBe(3);
  });

  it('reports exact counts for a partial (targeted) section', () => {
    const p = estimatePrevalence(20, 20, 20, true);
    expect(p.confidence).toBe('exact');
    expect(p.estimatedCount).toBe(20);
  });

  it('never extrapolates a partial section beyond what was scanned', () => {
    const p = estimatePrevalence(5, 5, 9999, true);
    expect(p.estimatedCount).toBe(5);
  });

  it('handles a zero sample without dividing by zero', () => {
    const p = estimatePrevalence(0, 0, 500);
    expect(p.estimatedCount).toBe(0);
    expect(p.confidence).toBe('low');
  });
});
