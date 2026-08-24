import { describe, it, expect } from 'vitest';
import { autoSampleSize, pickSample, allocateBudget } from '../services/sectionSampler';
import type { Section } from '../services/sectionClusterer';

function section(skeleton: string, urls: Array<{ url: string; lastmod?: string }>): Section {
  return {
    signature: `blog_post:${skeleton}`,
    skeleton,
    label: 'Blog posts',
    pageType: 'blog_post',
    urls: urls.map((u) => ({ ...u, pageType: 'blog_post' })),
  };
}

describe('autoSampleSize', () => {
  it('follows the tier table', () => {
    expect(autoSampleSize(1)).toBe(1);
    expect(autoSampleSize(3)).toBe(3);
    expect(autoSampleSize(20)).toBe(4);
    expect(autoSampleSize(100)).toBe(6);
    expect(autoSampleSize(500)).toBe(9);
    expect(autoSampleSize(1240)).toBe(12);
    expect(autoSampleSize(3400)).toBe(15);
    expect(autoSampleSize(50000)).toBe(18);
  });

  it('never exceeds the section size', () => {
    expect(autoSampleSize(2)).toBe(2);
  });
});

describe('pickSample', () => {
  const dated = Array.from({ length: 100 }, (_, i) => ({
    url: `https://x.com/blog/p-${i}`,
    lastmod: `20${String(10 + Math.floor(i / 10)).padStart(2, '0')}-01-01`,
  }));

  it('is deterministic across calls', () => {
    const s = section('/blog/{slug}', dated);
    expect(pickSample(s, 12).map((u) => u.url)).toEqual(pickSample(s, 12).map((u) => u.url));
  });

  it('returns everything when n covers the section', () => {
    const s = section('/blog/{slug}', dated.slice(0, 5));
    expect(pickSample(s, 10)).toHaveLength(5);
  });

  it('returns nothing for n <= 0', () => {
    expect(pickSample(section('/blog/{slug}', dated), 0)).toEqual([]);
  });

  it('spreads across lastmod history rather than taking the newest run', () => {
    const s = section('/blog/{slug}', dated);
    const years = new Set(pickSample(s, 10).map((u) => u.lastmod!.slice(0, 4)));
    // The fixture spans 10 distinct years; a "newest 10" pick yields 1 or 2.
    expect(years.size).toBeGreaterThanOrEqual(6);
  });

  it('spreads across every {category} value before repeating one', () => {
    const cats = ['a', 'b', 'c', 'd', 'e'];
    const urls = cats.flatMap((c) =>
      Array.from({ length: 20 }, (_, i) => ({ url: `https://x.com/shop/${c}/i-${i}` })),
    );
    const s: Section = {
      signature: 'product:/shop/{category}/{slug}',
      skeleton: '/shop/{category}/{slug}',
      label: 'Products',
      pageType: 'product',
      urls: urls.map((u) => ({ ...u, pageType: 'product' })),
    };
    const picked = pickSample(s, 5).map((u) => u.url.split('/')[4]);
    expect(new Set(picked).size).toBe(5);
  });

  it('falls back cleanly when fewer than half the section has lastmod', () => {
    const mixed = Array.from({ length: 100 }, (_, i) => ({
      url: `https://x.com/blog/p-${i}`,
      lastmod: i < 10 ? '2026-01-01' : undefined,
    }));
    expect(pickSample(section('/blog/{slug}', mixed), 12)).toHaveLength(12);
  });
});

describe('allocateBudget', () => {
  const req = (signature: string, totalPages: number, requested: number, typeWeight = 1.5) => ({
    signature,
    totalPages,
    requested,
    typeWeight,
  });

  it('gives every section at least one page on a tight cap', () => {
    const requests = Array.from({ length: 8 }, (_, i) => req(`s${i}`, 500, 9));
    const { allocated, dropped } = allocateBudget(requests, 10);
    expect(dropped).toEqual([]);
    expect(allocated.size).toBe(8);
    for (const v of allocated.values()) expect(v).toBeGreaterThanOrEqual(1);
    expect([...allocated.values()].reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(10);
  });

  it('drops the lowest-value sections when they outnumber the cap', () => {
    const requests = [req('big', 3000, 15, 1.5), req('mid', 500, 9, 1.5), req('tiny', 4, 4, 0.5)];
    const { allocated, dropped } = allocateBudget(requests, 2);
    expect(dropped).toEqual(['tiny']);
    expect(allocated.has('big')).toBe(true);
    expect(allocated.has('mid')).toBe(true);
  });

  it('never allocates more than a section holds', () => {
    const { allocated } = allocateBudget([req('small', 2, 9), req('big', 900, 12)], 200);
    expect(allocated.get('small')).toBe(2);
  });

  it('never allocates more than a section asked for', () => {
    // A generous cap must not inflate sections past their requested sample.
    const requests = [req('blog', 1240, 12), req('shop', 3400, 15), req('docs', 54, 6)];
    const { allocated } = allocateBudget(requests, 200);
    expect(allocated.get('blog')).toBe(12);
    expect(allocated.get('shop')).toBe(15);
    expect(allocated.get('docs')).toBe(6);
  });

  it('respects the cap exactly when demand exceeds it', () => {
    const requests = [req('a', 900, 12), req('b', 900, 12), req('c', 900, 12)];
    const { allocated } = allocateBudget(requests, 20);
    expect([...allocated.values()].reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(20);
  });

  it('returns empty for no sections', () => {
    const { allocated, dropped } = allocateBudget([], 10);
    expect(allocated.size).toBe(0);
    expect(dropped).toEqual([]);
  });

  it('reports every requested signature as dropped when the cap is zero or negative, rather than silently returning nothing', () => {
    const requests = [req('a', 100, 5), req('b', 40, 3)];
    const zero = allocateBudget(requests, 0);
    expect(zero.allocated.size).toBe(0);
    expect(zero.dropped).toEqual(['a', 'b']);

    const negative = allocateBudget(requests, -3);
    expect(negative.allocated.size).toBe(0);
    expect(negative.dropped).toEqual(['a', 'b']);
  });
});
