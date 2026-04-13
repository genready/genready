import { describe, it, expect } from 'vitest';
import {
  extractFirstSegment,
  extractExtCategory,
  globToRegex,
  globMatchesUrl,
  detectSegments,
  detectExtCategories,
} from './url-filter-utils';

describe('extractFirstSegment', () => {
  it('returns the first path segment', () => {
    expect(extractFirstSegment('https://example.com/blog/post-1')).toBe('blog');
    expect(extractFirstSegment('https://example.com/tag/ai/genready')).toBe('tag');
  });

  it('returns null for root and invalid URLs', () => {
    expect(extractFirstSegment('https://example.com/')).toBeNull();
    expect(extractFirstSegment('not-a-url')).toBeNull();
  });
});

describe('extractExtCategory', () => {
  it('classifies by extension', () => {
    expect(extractExtCategory('https://x.com/a.pdf')).toBe('pdf');
    expect(extractExtCategory('https://x.com/a/b/c.jpg')).toBe('image');
    expect(extractExtCategory('https://x.com/foo.zip')).toBe('archive');
    expect(extractExtCategory('https://x.com/rss.xml')).toBe('feed');
    expect(extractExtCategory('https://x.com/song.mp3')).toBe('media');
    expect(extractExtCategory('https://x.com/report.docx')).toBe('doc');
  });

  it('is case-insensitive', () => {
    expect(extractExtCategory('https://x.com/A.PDF')).toBe('pdf');
  });

  it('returns null for pages with no extension', () => {
    expect(extractExtCategory('https://x.com/about')).toBeNull();
    expect(extractExtCategory('https://x.com/')).toBeNull();
  });
});

describe('globToRegex / globMatchesUrl', () => {
  it('matches URL path-prefix globs', () => {
    const re = globToRegex('/tag/*')!;
    expect(globMatchesUrl('https://x.com/tag/ai', re)).toBe(true);
    expect(globMatchesUrl('https://x.com/tag/ai/genready', re)).toBe(true);
    expect(globMatchesUrl('https://x.com/blog/post', re)).toBe(false);
  });

  it('matches extension globs and rejects near-matches', () => {
    const re = globToRegex('*.pdf')!;
    expect(globMatchesUrl('https://x.com/a.pdf', re)).toBe(true);
    expect(globMatchesUrl('https://x.com/a.pdfx', re)).toBe(false);
    expect(globMatchesUrl('https://x.com/a.PDF', re)).toBe(true);
  });

  it('escapes regex specials', () => {
    const re = globToRegex('/a.b+c/*')!;
    expect(globMatchesUrl('https://x.com/a.b+c/foo', re)).toBe(true);
    expect(globMatchesUrl('https://x.com/aXb+c/foo', re)).toBe(false);
  });

  it('returns null for empty input', () => {
    expect(globToRegex('')).toBeNull();
    expect(globToRegex('   ')).toBeNull();
  });
});

describe('detectSegments', () => {
  it('counts and sorts by frequency', () => {
    const urls = [
      'https://x.com/blog/a',
      'https://x.com/blog/b',
      'https://x.com/blog/c',
      'https://x.com/tag/ai',
      'https://x.com/tag/ml',
      'https://x.com/docs/intro',
    ];
    const result = detectSegments(urls);
    expect(result[0]).toEqual({ segment: 'blog', count: 3 });
    expect(result[1]).toEqual({ segment: 'tag', count: 2 });
    expect(result[2]).toEqual({ segment: 'docs', count: 1 });
  });

  it('honors the limit', () => {
    const urls = ['a', 'b', 'c', 'd'].map((s, i) => `https://x.com/${s}${i}/foo`);
    expect(detectSegments(urls, 2)).toHaveLength(2);
  });
});

describe('detectExtCategories', () => {
  it('groups extensions by category', () => {
    const urls = [
      'https://x.com/a.pdf',
      'https://x.com/b.pdf',
      'https://x.com/img.jpg',
      'https://x.com/page',
    ];
    const result = detectExtCategories(urls);
    expect(result.find((r) => r.category === 'pdf')?.count).toBe(2);
    expect(result.find((r) => r.category === 'image')?.count).toBe(1);
    expect(result).toHaveLength(2);
  });
});
