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
  buildSamplingExplanation,
  computeCoveredPages,
  isAboveSuggestedSample,
  fitToPlan,
  removeDroppedSignatures,
  initialCurationState,
  describeFitCoverage,
  describeFitDrops,
  describeZeroSectionBudget,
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
    expect(displaySkeleton('__other__')).toBe('Smaller groups combined to keep this list short');
  });

  it('passes through a normal skeleton unchanged', () => {
    expect(displaySkeleton('/blog/{slug}')).toBe('/blog/{slug}');
  });
});

describe('buildSamplingExplanation', () => {
  it('says why a sample is enough before it quotes an example', () => {
    const message = buildSamplingExplanation([blog], new Set(), {});
    expect(message).toContain('Pages in one section share a template');
    expect(message).toContain('apply the results to the whole section');
  });

  it('quotes the largest qualifying selected section by real numbers', () => {
    const selected = new Set([blog.signature, utility.signature]);
    const sizes = { [blog.signature]: 12, [utility.signature]: 4 };
    const message = buildSamplingExplanation([blog, utility], selected, sizes);
    expect(message).toContain('12 of your 1,240 blog posts stand for all 1,240');
  });

  it('gives no example when nothing is selected', () => {
    const message = buildSamplingExplanation([blog, utility], new Set(), {});
    expect(message).not.toContain('1,240');
    expect(message).not.toContain('For example');
  });

  it('gives no example when every selected section is fully sampled', () => {
    const selected = new Set([blog.signature]);
    const sizes = { [blog.signature]: blog.totalPages };
    const message = buildSamplingExplanation([blog], selected, sizes);
    expect(message).not.toContain('1,240');
  });

  it('skips a selected section with a zero sample size', () => {
    const selected = new Set([blog.signature]);
    const sizes = { [blog.signature]: 0 };
    const message = buildSamplingExplanation([blog], selected, sizes);
    expect(message).not.toContain('1,240');
  });

  it('prefers the section with the most total pages among qualifying candidates', () => {
    const big = { ...blog, signature: 'big', label: 'Big pages', totalPages: 5000 };
    const small = { ...blog, signature: 'small', label: 'Small pages', totalPages: 50 };
    const selected = new Set(['big', 'small']);
    const sizes = { big: 10, small: 5 };
    const message = buildSamplingExplanation([small, big], selected, sizes);
    expect(message).toContain('10 of your 5,000 big pages');
  });
});

describe('computeCoveredPages', () => {
  it('counts every page of each selected section that has a sample', () => {
    const selected = new Set([blog.signature, utility.signature]);
    const sizes = { [blog.signature]: 12, [utility.signature]: 4 };
    expect(computeCoveredPages(sections, selected, sizes)).toBe(1246);
  });

  it('skips deselected sections and sections with a zero sample', () => {
    const selected = new Set([blog.signature, utility.signature]);
    const sizes = { [blog.signature]: 12, [utility.signature]: 0 };
    expect(computeCoveredPages(sections, selected, sizes)).toBe(1240);
    expect(computeCoveredPages(sections, new Set([utility.signature]), sizes)).toBe(0);
  });
});

describe('isAboveSuggestedSample', () => {
  it('is true only when the size goes past the suggested sample', () => {
    expect(isAboveSuggestedSample(blog, 13)).toBe(true);
    expect(isAboveSuggestedSample(blog, 12)).toBe(false);
    expect(isAboveSuggestedSample(blog, 3)).toBe(false);
  });
});

describe('fitToPlan', () => {
  function makeSection(
    signature: string,
    label: string,
    pageType: string,
    totalPages: number,
    sampleSize: number,
  ): SectionSnapshot {
    return {
      signature,
      skeleton: signature,
      label,
      pageType,
      totalPages,
      sampleSize,
      exampleUrls: [],
    };
  }

  it('spec scenario: 14,000-page site, 8 sections, planCap 10 - every section gets at least 1 page and the total stays at or under the cap', () => {
    const sections: SectionSnapshot[] = [
      makeSection('blog_post:/blog/{slug}', 'Blog posts', 'blog_post', 1240, 12),
      makeSection('news:/news/{slug}', 'News', 'blog_post', 40, 5),
      makeSection('product:/shop/{category}/{slug}', 'Products', 'product', 3400, 15),
      makeSection('product:/shop/*/reviews/{id}', 'Product reviews', 'product', 9100, 15),
      makeSection('documentation:/docs/api/{slug}', 'Docs - API', 'documentation', 54, 6),
      makeSection('documentation:/docs/guides/{slug}', 'Docs - Guides', 'documentation', 34, 6),
      makeSection('informational:/{slug}', 'Top-level pages', 'informational', 11, 11),
      makeSection('utility:/utility/{slug}', 'Utility', 'utility', 6, 4),
    ];
    const selected = new Set(sections.map((s) => s.signature));
    const sizes = defaultSampleSizes(sections);

    const { sizes: fitted, dropped } = fitToPlan(sections, selected, sizes, 10);

    expect(dropped).toEqual([]);
    for (const s of sections) {
      expect(fitted[s.signature]).toBeGreaterThanOrEqual(1);
    }
    const total = sections.reduce((sum, s) => sum + fitted[s.signature], 0);
    expect(total).toBeLessThanOrEqual(10);
  });

  it('reports dropped sections by signature when more sections are selected than the cap allows, rather than silently vanishing them', () => {
    const big = makeSection('blog_post:/blog/{slug}', 'Blog posts', 'blog_post', 3000, 15);
    const mid = makeSection('blog_post:/news/{slug}', 'News', 'blog_post', 500, 9);
    const tiny = makeSection('utility:/legal/{slug}', 'Legal', 'utility', 4, 4);
    const sections = [big, mid, tiny];
    const selected = new Set(sections.map((s) => s.signature));
    const sizes = defaultSampleSizes(sections);

    const { sizes: fitted, dropped } = fitToPlan(sections, selected, sizes, 2);

    expect(dropped).toEqual([tiny.signature]);
    expect(fitted[big.signature]).toBeGreaterThanOrEqual(1);
    expect(fitted[mid.signature]).toBeGreaterThanOrEqual(1);
    expect(fitted[tiny.signature]).toBe(0);
  });

  it('with plan headroom, never inflates a section past what it asked for', () => {
    const blogSection = makeSection('blog_post:/blog/{slug}', 'Blog posts', 'blog_post', 1240, 12);
    const shopSection = makeSection(
      'product:/shop/{category}/{slug}',
      'Products',
      'product',
      3400,
      15,
    );
    const docsSection = makeSection('documentation:/docs/{slug}', 'Docs', 'documentation', 54, 6);
    const sections = [blogSection, shopSection, docsSection];
    const selected = new Set(sections.map((s) => s.signature));
    const sizes = defaultSampleSizes(sections);

    const { sizes: fitted } = fitToPlan(sections, selected, sizes, 200);

    expect(fitted[blogSection.signature]).toBe(12);
    expect(fitted[shopSection.signature]).toBe(15);
    expect(fitted[docsSection.signature]).toBe(6);
  });

  it('returns the sizes unchanged and no drops for an empty selection', () => {
    const sections = [blog, utility];
    const sizes = defaultSampleSizes(sections);

    const { sizes: fitted, dropped } = fitToPlan(sections, new Set(), sizes, 10);

    expect(fitted).toEqual(sizes);
    expect(dropped).toEqual([]);
  });

  it('caps a single section larger than the plan at the plan cap', () => {
    const huge = makeSection('blog_post:/blog/{slug}', 'Blog posts', 'blog_post', 50000, 18);
    const sections = [huge];
    const selected = new Set([huge.signature]);
    const sizes = defaultSampleSizes(sections);

    const { sizes: fitted, dropped } = fitToPlan(sections, selected, sizes, 5);

    expect(dropped).toEqual([]);
    expect(fitted[huge.signature]).toBe(5);
  });

  it('reports budgetExhausted and drops every selected section when the section budget is zero - manual URLs exactly equal to planCap', () => {
    const a = makeSection('blog_post:/blog/{slug}', 'Blog posts', 'blog_post', 100, 5);
    const b = makeSection('documentation:/docs/{slug}', 'Docs', 'documentation', 40, 3);
    const sections = [a, b];
    const selected = new Set(sections.map((s) => s.signature));
    const sizes = defaultSampleSizes(sections);

    // planCap: 10, extraUrls: 10 -> sectionCap = 10 - 10 = 0.
    const sectionCap = Math.max(0, 10 - 10);
    const {
      sizes: fitted,
      dropped,
      budgetExhausted,
    } = fitToPlan(sections, selected, sizes, sectionCap);

    expect(budgetExhausted).toBe(true);
    expect(dropped).toEqual([a.signature, b.signature]);
    expect(fitted[a.signature]).toBe(0);
    expect(fitted[b.signature]).toBe(0);
  });

  it('reports budgetExhausted when manual URLs exceed planCap, without going negative or silently no-opping', () => {
    const a = makeSection('blog_post:/blog/{slug}', 'Blog posts', 'blog_post', 100, 5);
    const sections = [a];
    const selected = new Set([a.signature]);
    const sizes = defaultSampleSizes(sections);

    // planCap: 10, extraUrls: 15 -> sectionCap clamps to 0, not -5.
    const sectionCap = Math.max(0, 10 - 15);
    expect(sectionCap).toBe(0);

    const { dropped, budgetExhausted } = fitToPlan(sections, selected, sizes, sectionCap);
    expect(budgetExhausted).toBe(true);
    expect(dropped).toEqual([a.signature]);
  });

  it('still fits normally, with the per-section floor of 1, when manual URLs land just below planCap', () => {
    const a = makeSection('blog_post:/blog/{slug}', 'Blog posts', 'blog_post', 100, 5);
    const sections = [a];
    const selected = new Set([a.signature]);
    const sizes = defaultSampleSizes(sections);

    // planCap: 10, extraUrls: 9 -> sectionCap = 1: still fundable.
    const sectionCap = Math.max(0, 10 - 9);
    const {
      sizes: fitted,
      dropped,
      budgetExhausted,
    } = fitToPlan(sections, selected, sizes, sectionCap);

    expect(budgetExhausted).toBe(false);
    expect(dropped).toEqual([]);
    expect(fitted[a.signature]).toBe(1);
  });

  it('is not budgetExhausted for an empty selection even at planCap 0', () => {
    const sections = [blog, utility];
    const sizes = defaultSampleSizes(sections);

    const { dropped, budgetExhausted } = fitToPlan(sections, new Set(), sizes, 0);

    expect(budgetExhausted).toBe(false);
    expect(dropped).toEqual([]);
  });
});

describe('describeZeroSectionBudget', () => {
  it('says "use up all of" when manual URLs exactly equal the cap', () => {
    const message = describeZeroSectionBudget(10, 10);
    expect(message).toContain('Your 10 manually-added URLs');
    expect(message).toContain('already use up all of');
    expect(message).toContain("plan's 10-page limit");
    expect(message).toContain('Remove some manually-added URLs, or upgrade your plan');
  });

  it('says "exceed" when manual URLs are over the cap', () => {
    const message = describeZeroSectionBudget(15, 10);
    expect(message).toContain('already exceed');
    expect(message).toContain("plan's 10-page limit");
  });

  it('uses singular grammar for exactly one manually-added URL', () => {
    const message = describeZeroSectionBudget(1, 0);
    expect(message).toContain('Your 1 manually-added URL ');
    expect(message).toContain('already exceeds');
  });
});

describe('removeDroppedSignatures', () => {
  it('removes only the dropped signatures from the selection', () => {
    const selected = new Set(['a', 'b', 'c']);
    expect(removeDroppedSignatures(selected, ['b'])).toEqual(new Set(['a', 'c']));
  });

  it('returns an equivalent copy when nothing was dropped', () => {
    const selected = new Set(['a', 'b']);
    const next = removeDroppedSignatures(selected, []);
    expect(next).toEqual(selected);
    expect(next).not.toBe(selected);
  });
});

describe('initialCurationState', () => {
  const roomy = [
    {
      signature: 'blog_post:/blog/{slug}',
      skeleton: '/blog/{slug}',
      label: 'Blog posts',
      pageType: 'blog_post',
      totalPages: 1240,
      sampleSize: 12,
      exampleUrls: [],
    },
  ];

  it('is a no-op when the defaults are already within the plan cap', () => {
    const state = initialCurationState(roomy, 200);
    expect(state.autoFitted).toBe(false);
    expect(state.dropped).toEqual([]);
    expect(state.sizes).toEqual(defaultSampleSizes(roomy));
    expect(state.selected).toEqual(defaultSelectedSignatures(roomy));
  });

  it('fits the defaults to the plan cap when they exceed it, and deselects any drops', () => {
    const eight: typeof roomy = Array.from({ length: 8 }, (_, i) => ({
      signature: `blog_post:/s${i}/{slug}`,
      skeleton: `/s${i}/{slug}`,
      label: `Section ${i}`,
      pageType: 'blog_post',
      totalPages: 1000,
      sampleSize: 12,
      exampleUrls: [],
    }));

    const state = initialCurationState(eight, 10);

    expect(state.autoFitted).toBe(true);
    const total = eight.reduce((sum, s) => sum + (state.sizes[s.signature] ?? 0), 0);
    expect(total).toBeLessThanOrEqual(10);
    for (const sig of state.dropped) {
      expect(state.selected.has(sig)).toBe(false);
    }
  });
});

describe('describeFitCoverage', () => {
  it('reports a single depth when every selected section got the same size', () => {
    const a = { ...blog, signature: 'a', label: 'A' };
    const b = { ...blog, signature: 'b', label: 'B' };
    const sections = [a, b];
    const selected = new Set(['a', 'b']);
    const sizes = { a: 1, b: 1 };
    expect(describeFitCoverage(sections, selected, sizes)).toBe(
      'All 2 sections covered, 1 page each (2 pages total).',
    );
  });

  it('reports a range when sizes differ', () => {
    const a = { ...blog, signature: 'a', label: 'A' };
    const b = { ...blog, signature: 'b', label: 'B' };
    const sections = [a, b];
    const selected = new Set(['a', 'b']);
    const sizes = { a: 1, b: 5 };
    expect(describeFitCoverage(sections, selected, sizes)).toBe(
      'All 2 sections covered, 1-5 pages each (6 pages total).',
    );
  });

  it('handles an empty selection', () => {
    expect(describeFitCoverage([blog], new Set(), {})).toBe('No sections selected.');
  });
});

describe('describeFitDrops', () => {
  it('returns null when nothing was dropped', () => {
    expect(describeFitDrops([blog, utility], [])).toBeNull();
  });

  it('names dropped sections by label', () => {
    const message = describeFitDrops([blog, utility], [utility.signature]);
    expect(message).toContain('Utility pages');
    expect(message).toContain('1 section');
  });
});
