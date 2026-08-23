import { describe, it, expect } from 'vitest';
import { allocateBudget, autoSampleSize, pickSample } from '../services/sectionSampler';
import { clusterSections } from '../services/sectionClusterer';

const u = (url: string, pageType: string) => ({ url, pageType });

// Exercises the exact composition submitSectionCuration performs, without a DB.
function planPages(
  urls: Array<{ url: string; pageType: string }>,
  planCap: number,
): { total: number; perSection: Map<string, number> } {
  const sections = clusterSections(urls);
  const { allocated } = allocateBudget(
    sections.map((s) => ({
      signature: s.signature,
      totalPages: s.urls.length,
      requested: autoSampleSize(s.urls.length),
      typeWeight: 1.5,
    })),
    planCap,
  );
  const perSection = new Map<string, number>();
  let total = 0;
  for (const s of sections) {
    const picked = pickSample(s, allocated.get(s.signature) ?? 0);
    perSection.set(s.signature, picked.length);
    total += picked.length;
  }
  return { total, perSection };
}

describe('section curation budgeting', () => {
  const bigSite = [
    ...Array.from({ length: 1240 }, (_, i) => u(`https://x.com/blog/p-${i}`, 'blog_post')),
    ...Array.from({ length: 3400 }, (_, i) => u(`https://x.com/shop/c${i % 20}/i-${i}`, 'product')),
    ...Array.from({ length: 54 }, (_, i) => u(`https://x.com/docs/api/d-${i}`, 'documentation')),
  ];

  it('never exceeds the free plan cap', () => {
    expect(planPages(bigSite, 10).total).toBeLessThanOrEqual(10);
  });

  it('covers every section at depth 1 on the free plan', () => {
    const { perSection } = planPages(bigSite, 10);
    for (const n of perSection.values()) expect(n).toBeGreaterThanOrEqual(1);
  });

  it('gives real depth on the pro plan', () => {
    const { total } = planPages(bigSite, 200);
    expect(total).toBeGreaterThan(30);
    expect(total).toBeLessThanOrEqual(200);
  });
});
