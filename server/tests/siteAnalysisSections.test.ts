import { describe, it, expect, vi } from 'vitest';

vi.mock('../db', () => ({ db: {} }));

import { buildSectionSnapshots } from '../services/siteAnalysisService';

const u = (url: string, pageType: string) => ({ url, pageType });

describe('buildSectionSnapshots', () => {
  const urls = [
    ...Array.from({ length: 1240 }, (_, i) => u(`https://x.com/blog/p-${i}`, 'blog_post')),
    ...Array.from({ length: 11 }, (_, i) => u(`https://x.com/page-${i}`, 'informational')),
  ];

  it('reports the full discovered size as the extrapolation basis', () => {
    const blog = buildSectionSnapshots(urls).find((s) => s.pageType === 'blog_post')!;
    expect(blog.totalPages).toBe(1240);
  });

  it('suggests a sample size from the tier table', () => {
    const blog = buildSectionSnapshots(urls).find((s) => s.pageType === 'blog_post')!;
    expect(blog.sampleSize).toBe(12);
  });

  it('includes up to three example URLs', () => {
    const blog = buildSectionSnapshots(urls).find((s) => s.pageType === 'blog_post')!;
    expect(blog.exampleUrls).toHaveLength(3);
    for (const e of blog.exampleUrls) expect(e).toContain('/blog/');
  });

  it('omits the partial flag by default', () => {
    expect(buildSectionSnapshots(urls)[0].partial).toBeUndefined();
  });

  it('marks every section partial when asked', () => {
    for (const s of buildSectionSnapshots(urls, true)) expect(s.partial).toBe(true);
  });

  it('returns an empty array for no URLs', () => {
    expect(buildSectionSnapshots([])).toEqual([]);
  });
});

describe('targeted analysis sections', () => {
  it('marks every section partial so extrapolation is disabled', () => {
    const urls = Array.from({ length: 20 }, (_, i) => u(`https://x.com/blog/p-${i}`, 'blog_post'));
    const snapshots = buildSectionSnapshots(urls, true);
    expect(snapshots.length).toBeGreaterThan(0);
    for (const s of snapshots) {
      expect(s.partial).toBe(true);
      expect(s.totalPages).toBeLessThanOrEqual(20);
    }
  });
});
