import { describe, it, expect } from 'vitest';
import { isExtrapolatedRun } from '../services/runRegime';
import type { SectionSnapshot } from '@shared/sections';

function section(overrides: Partial<SectionSnapshot> = {}): SectionSnapshot {
  return {
    signature: 'blog_post:/blog/{slug}',
    skeleton: '/blog/{slug}',
    label: 'Blog posts',
    pageType: 'blog_post',
    totalPages: 1240,
    sampleSize: 12,
    exampleUrls: [],
    ...overrides,
  };
}

describe('isExtrapolatedRun (B3)', () => {
  it('is false when there are no sections (legacy / flag off)', () => {
    expect(isExtrapolatedRun(null)).toBe(false);
    expect(isExtrapolatedRun([])).toBe(false);
  });

  it('is false when every section is partial (targeted fix-verification re-scan)', () => {
    expect(isExtrapolatedRun([section({ partial: true })])).toBe(false);
  });

  it('is true when at least one section is not partial', () => {
    expect(isExtrapolatedRun([section()])).toBe(true);
  });

  it('is true when a mix of partial and non-partial sections is present', () => {
    expect(
      isExtrapolatedRun([
        section({ signature: 'a', partial: true }),
        section({ signature: 'b' }),
      ]),
    ).toBe(true);
  });
});
