import { describe, it, expect } from 'vitest';
import { computeSchemaConsistency } from '../services/siteChecks/schemaConsistency';

const blog = (n: number, types: string[]) => ({
  url: `https://x.com/blog/${n}`,
  pageType: 'blog_post',
  schemaTypesFound: types,
});

describe('computeSchemaConsistency', () => {
  it('flags minority pages missing the majority schema type', () => {
    const pages = [
      blog(1, ['Article']),
      blog(2, ['Article']),
      blog(3, ['Article', 'BreadcrumbList']),
      blog(4, []),
    ];
    const result = computeSchemaConsistency(pages);
    expect(result.status).toBe('warn');
    expect(result.gaps).toEqual([
      {
        pageType: 'blog_post',
        expectedType: 'Article',
        withCount: 3,
        missingCount: 1,
        missingUrls: ['https://x.com/blog/4'],
      },
    ]);
    // BreadcrumbList is 1/4 (25%), not a majority: no gap for it
  });

  it('skips page types with fewer than 3 pages and passes with no gaps', () => {
    const pages = [blog(1, ['Article']), blog(2, [])];
    const result = computeSchemaConsistency(pages);
    expect(result.status).toBe('pass');
    expect(result.gaps).toEqual([]);
  });

  it('reports no gap when every page has the expected type', () => {
    const pages = [blog(1, ['Article']), blog(2, ['Article']), blog(3, ['Article'])];
    expect(computeSchemaConsistency(pages).status).toBe('pass');
  });
});
