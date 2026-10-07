// AGY-06: the page cap was tested only at the Free size (10). A live run of
// 1,000+ pages is too heavy for production, so these check the three places
// that enforce the cap at the Pro (1,000) and Agency (5,000) sizes.
import { describe, it, expect, vi } from 'vitest';

vi.mock('../db', () => ({ db: {} }));

import { getSiteAnalysisPageCap } from '@shared/plans';
import { allocateBudget } from '@shared/sectionBudget';
import { ensureHomepageSampled, sampleUrls } from '../services/siteAnalysisService';
import type { ClassifiedUrl } from '../services/siteAnalysisService';

const TYPES = ['blog_post', 'product', 'documentation', 'informational'] as const;
const discovered = (n: number): ClassifiedUrl[] =>
  Array.from({ length: n }, (_, i) => ({
    url: `https://shop.test/p/${i}`,
    pageType: TYPES[i % TYPES.length],
  })) as ClassifiedUrl[];

describe.each([
  ['pro', 1000],
  ['agency', 5000],
] as const)('%s page cap', (plan, cap) => {
  it(`is ${cap}`, () => {
    expect(getSiteAnalysisPageCap(plan)).toBe(cap);
  });

  it('samples no more than the cap from a larger site (page-type curation)', () => {
    const sampled = sampleUrls(discovered(cap * 2 + 7), getSiteAnalysisPageCap(plan));
    expect(sampled).toHaveLength(cap);
    expect(new Set(sampled.map((s) => s.url)).size).toBe(cap);
  });

  it('keeps every page of a site under the cap', () => {
    expect(sampleUrls(discovered(cap - 1), getSiteAnalysisPageCap(plan))).toHaveLength(cap - 1);
  });

  it('allocates no more than the cap across sections (section curation)', () => {
    const requests = Array.from({ length: 12 }, (_, i) => ({
      signature: `s${i}`,
      totalPages: cap,
      requested: Math.ceil(cap / 3),
      typeWeight: 1 + (i % 3) * 0.2,
    }));
    const { allocated } = allocateBudget(requests, getSiteAnalysisPageCap(plan));
    const total = Array.from(allocated.values()).reduce((a, b) => a + b, 0);
    expect(total).toBeLessThanOrEqual(cap);
    expect(total).toBeGreaterThan(cap * 0.9);
  });

  it('stays at the cap when the homepage is forced in', () => {
    const sampled = sampleUrls(discovered(cap * 2), getSiteAnalysisPageCap(plan));
    const home = ensureHomepageSampled(sampled, 'shop.test', [], getSiteAnalysisPageCap(plan));
    expect(home?.url).toBe('https://shop.test/');
    expect(sampled).toHaveLength(cap);
  });
});
