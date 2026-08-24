import { describe, it, expect } from 'vitest';
import type { SectionSnapshot } from '@shared/sections';
import {
  clampSampleSize,
  defaultSelectedSignatures,
  defaultSampleSizes,
  computeSelectionTotal,
  exceedsPlanCap,
  buildSectionSelectionPayload,
  parseManualUrls,
  displaySkeleton,
} from './section-curation-utils';

const blog: SectionSnapshot = {
  signature: 'blog_post:/blog/{slug}',
  skeleton: '/blog/{slug}',
  label: 'Blog posts',
  pageType: 'blog_post',
  totalPages: 1240,
  sampleSize: 12,
  exampleUrls: [],
};

const utility: SectionSnapshot = {
  signature: 'utility:/{slug}',
  skeleton: '/{slug}',
  label: 'Utility pages',
  pageType: 'utility',
  totalPages: 6,
  sampleSize: 4,
  exampleUrls: [],
};

const sections = [blog, utility];

describe('clampSampleSize', () => {
  it('clamps a value above the section total down to the total', () => {
    expect(clampSampleSize(99999, 1240)).toBe(1240);
    expect(clampSampleSize('99999', 1240)).toBe(1240);
  });

  it('allows a size of zero', () => {
    expect(clampSampleSize(0, 1240)).toBe(0);
    expect(clampSampleSize('0', 1240)).toBe(0);
  });

  it('clamps negative input to zero', () => {
    expect(clampSampleSize(-5, 1240)).toBe(0);
  });

  it('treats NaN (unparseable input) as zero', () => {
    expect(clampSampleSize('abc', 1240)).toBe(0);
    expect(clampSampleSize(Number.NaN, 1240)).toBe(0);
    expect(clampSampleSize('', 1240)).toBe(0);
  });

  it('passes through an in-range value unchanged', () => {
    expect(clampSampleSize(50, 1240)).toBe(50);
  });
});

describe('defaultSelectedSignatures', () => {
  it('starts utility-type sections deselected and everything else selected', () => {
    const selected = defaultSelectedSignatures(sections);
    expect(selected.has(blog.signature)).toBe(true);
    expect(selected.has(utility.signature)).toBe(false);
  });

  it('returns an empty set for an empty section list', () => {
    expect(defaultSelectedSignatures([]).size).toBe(0);
  });
});

describe('defaultSampleSizes', () => {
  it('seeds each signature with the section snapshot sample size', () => {
    expect(defaultSampleSizes(sections)).toEqual({
      [blog.signature]: 12,
      [utility.signature]: 4,
    });
  });
});

describe('computeSelectionTotal', () => {
  const sizes = defaultSampleSizes(sections);

  it('sums sample sizes of selected sections plus manually-added URLs', () => {
    const selected = new Set([blog.signature, utility.signature]);
    expect(computeSelectionTotal(sections, selected, sizes, 3)).toBe(12 + 4 + 3);
  });

  it('excludes deselected sections from the total', () => {
    const selected = new Set([blog.signature]);
    expect(computeSelectionTotal(sections, selected, sizes, 0)).toBe(12);
  });

  it('is zero for an empty selection with no manual URLs', () => {
    expect(computeSelectionTotal(sections, new Set(), sizes, 0)).toBe(0);
  });

  it('counts manual URLs alone when nothing is selected', () => {
    expect(computeSelectionTotal(sections, new Set(), sizes, 5)).toBe(5);
  });
});

describe('exceedsPlanCap', () => {
  it('is false when the total exactly equals the cap', () => {
    expect(exceedsPlanCap(200, 200)).toBe(false);
  });

  it('is true when the total is one over the cap', () => {
    expect(exceedsPlanCap(201, 200)).toBe(true);
  });

  it('is false when comfortably under the cap', () => {
    expect(exceedsPlanCap(5, 200)).toBe(false);
  });
});

describe('buildSectionSelectionPayload', () => {
  it('includes only selected sections with a positive sample size', () => {
    const selected = new Set([blog.signature, utility.signature]);
    const sizes = { [blog.signature]: 12, [utility.signature]: 0 };
    expect(buildSectionSelectionPayload(sections, selected, sizes)).toEqual([
      { signature: blog.signature, sampleSize: 12 },
    ]);
  });

  it('excludes deselected sections even with a positive sample size', () => {
    const selected = new Set([blog.signature]);
    const sizes = { [blog.signature]: 12, [utility.signature]: 4 };
    expect(buildSectionSelectionPayload(sections, selected, sizes)).toEqual([
      { signature: blog.signature, sampleSize: 12 },
    ]);
  });

  it('returns an empty array for an empty selection', () => {
    expect(buildSectionSelectionPayload(sections, new Set(), defaultSampleSizes(sections))).toEqual(
      [],
    );
  });

  it('treats a missing size entry as zero and excludes it', () => {
    const selected = new Set([blog.signature]);
    expect(buildSectionSelectionPayload(sections, selected, {})).toEqual([]);
  });
});

describe('parseManualUrls', () => {
  it('trims whitespace and drops blank lines', () => {
    expect(parseManualUrls('  https://x.com/a  \n\n https://x.com/b \n')).toEqual([
      'https://x.com/a',
      'https://x.com/b',
    ]);
  });

  it('splits on newlines, commas, and semicolons', () => {
    expect(parseManualUrls('https://x.com/a, https://x.com/b; https://x.com/c')).toEqual([
      'https://x.com/a',
      'https://x.com/b',
      'https://x.com/c',
    ]);
  });

  it('de-duplicates repeated URLs', () => {
    expect(parseManualUrls('https://x.com/a\nhttps://x.com/a\nhttps://x.com/b')).toEqual([
      'https://x.com/a',
      'https://x.com/b',
    ]);
  });

  it('returns an empty array for blank input', () => {
    expect(parseManualUrls('   \n  \n')).toEqual([]);
  });
});

describe('displaySkeleton (C2)', () => {
  it('renders the internal __other__ sentinel as readable text', () => {
    expect(displaySkeleton('__other__')).not.toBe('__other__');
    expect(displaySkeleton('__other__')).toBe('Various pages');
  });

  it('passes through a normal skeleton unchanged', () => {
    expect(displaySkeleton('/blog/{slug}')).toBe('/blog/{slug}');
  });
});
