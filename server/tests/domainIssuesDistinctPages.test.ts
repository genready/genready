import { describe, it, expect, vi } from 'vitest';

vi.mock('../db', () => ({ db: {} }));
vi.mock('@shared/scoring', () => ({ calculateDetailedContentScore: () => ({ overall: 5 }) }));
// One page can carry the same metric more than once: hdrobots.com pages each had
// two "Quick Win" items on 2026-10-03, and the run reported ~103 pages affected
// out of sections holding ~94.
vi.mock('../services/fixChecklistService', () => ({
  generateFixChecklist: () => [
    {
      severity: 'medium',
      category: 'content',
      metric: 'Quick Win',
      problem: '',
      fix: 'Add dates.',
    },
    {
      severity: 'medium',
      category: 'content',
      metric: 'Quick Win',
      problem: '',
      fix: 'Expand content.',
    },
  ],
}));

import { computeDomainIssues } from '../services/domainIssuesAggregator';

const SECTION = {
  signature: 'blog_post:/{slug}',
  skeleton: '/{slug}',
  label: 'Blog posts',
  pageType: 'blog_post',
  totalPages: 84,
  sampleSize: 2,
  exampleUrls: [],
};

const pages = [0, 1].map((i) => ({
  id: `p${i}`,
  url: `https://hdrobots.com/post-${i}`,
  pageType: 'blog_post',
  status: 'complete',
  sectionId: SECTION.signature,
  report: { id: `r${i}`, status: 'complete', deterministicData: {} },
}));

describe('pages affected', () => {
  it('counts each page once, however many items it has for the metric', () => {
    const [quickWin] = computeDomainIssues(pages as any, [SECTION] as any);

    expect(quickWin.metric).toBe('Quick Win');
    expect(quickWin.scannedPageCount).toBe(2);
    // 2 of 2 sampled pages flagged -> the whole 84-page section, never more.
    expect(quickWin.affectedPageCount).toBe(84);
  });

  it('lists each affected page once among the examples', () => {
    const [quickWin] = computeDomainIssues(pages as any, [SECTION] as any);
    const urls = quickWin.examplePages.map((p) => p.url);

    expect(new Set(urls).size).toBe(urls.length);
  });
});
