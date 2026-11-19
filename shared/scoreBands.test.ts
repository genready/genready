import { describe, it, expect } from 'vitest';
import { scoreBand, crawlabilitySummary } from './scoreBands';
import { getReadinessDescription } from './scoring';
import { getScoreColor } from '../client/src/lib/score-color';

/**
 * One scale for every score colour and label. The label and the ring used to
 * disagree (label Pass at 80, ring green at 85), so an 82 read "Pass" on an
 * amber ring and the help article needed a six-row table to explain it.
 */
describe('scoreBand', () => {
  it.each([
    [100, 'pass'],
    [85, 'pass'],
    [84, 'fair'],
    [50, 'fair'],
    [49, 'fail'],
    [0, 'fail'],
  ] as const)('puts %i in %s', (score, band) => {
    expect(scoreBand(score)).toBe(band);
  });

  it('bands the number the reader sees, not the unrounded one', () => {
    expect(scoreBand(84.6)).toBe('pass');
    expect(scoreBand(49.5)).toBe('fair');
    expect(scoreBand(49.4)).toBe('fail');
  });
});

describe('crawlabilitySummary', () => {
  // It used its own 85/60/30 tiers, so a 55 read "Significant issues" next to
  // an amber Fair ring.
  it.each([
    [85, 'Pass.'],
    [84, 'Fair.'],
    [50, 'Fair.'],
    [49, 'Fail.'],
  ])('opens score %i with %s', (score, word) => {
    expect(crawlabilitySummary(score).startsWith(word)).toBe(true);
  });

  it('has exactly one sentence set per band', () => {
    expect(new Set([100, 85].map(crawlabilitySummary)).size).toBe(1);
    expect(new Set([84, 60, 50].map(crawlabilitySummary)).size).toBe(1);
    expect(new Set([49, 30, 0].map(crawlabilitySummary)).size).toBe(1);
  });
});

describe('label and colour agree', () => {
  const hue = { pass: 'emerald', fair: 'amber', fail: 'red' } as const;
  const label = { pass: 'Pass', fair: 'Fair', fail: 'Fail' } as const;

  it.each([100, 85, 84, 50, 49, 0])('score %i gets one band everywhere', (score) => {
    const band = scoreBand(score);
    const readiness = getReadinessDescription(score);
    expect(readiness.text).toBe(label[band]);
    expect(readiness.color).toContain(hue[band]);
    expect(getScoreColor(score)).toContain(hue[band]);
  });
});
