import { describe, it, expect } from 'vitest';
import {
  extractExtCategory,
  detectExtCategories,
  buildPathTree,
  isUrlExcludedByPaths,
  subtreeHasExcludedDescendant,
} from './url-filter-utils';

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

describe('buildPathTree', () => {
  it('groups URLs by path segment', () => {
    const urls = [
      'https://x.com/blog/a',
      'https://x.com/blog/b',
      'https://x.com/blog/2026/post',
      'https://x.com/docs/intro',
      'https://x.com/',
    ];
    const root = buildPathTree(urls);
    expect(root.subtreeCount).toBe(5);
    expect(root.directCount).toBe(1); // the homepage
    const blog = root.children.find((c) => c.name === 'blog');
    expect(blog).toBeDefined();
    expect(blog!.subtreeCount).toBe(3);
    expect(blog!.fullPath).toBe('/blog');
    const year = blog!.children.find((c) => c.name === '2026');
    expect(year).toBeDefined();
    expect(year!.fullPath).toBe('/blog/2026');
    expect(year!.subtreeCount).toBe(1);
  });

  it('sorts children by subtree size descending', () => {
    const urls = [
      'https://x.com/small/a',
      'https://x.com/big/a',
      'https://x.com/big/b',
      'https://x.com/big/c',
      'https://x.com/medium/a',
      'https://x.com/medium/b',
    ];
    const root = buildPathTree(urls);
    expect(root.children.map((c) => c.name)).toEqual(['big', 'medium', 'small']);
  });

  it('handles malformed URLs gracefully', () => {
    const root = buildPathTree(['not a url', 'https://x.com/ok']);
    expect(root.subtreeCount).toBe(1);
    expect(root.children[0].name).toBe('ok');
  });
});

describe('isUrlExcludedByPaths', () => {
  it('matches exact and ancestor paths', () => {
    const excluded = new Set(['/blog']);
    expect(isUrlExcludedByPaths('https://x.com/blog', excluded)).toBe(true);
    expect(isUrlExcludedByPaths('https://x.com/blog/post', excluded)).toBe(true);
    expect(isUrlExcludedByPaths('https://x.com/blog/2026/foo', excluded)).toBe(true);
    expect(isUrlExcludedByPaths('https://x.com/about', excluded)).toBe(false);
  });

  it('does not falsely match sibling prefixes', () => {
    const excluded = new Set(['/blog']);
    expect(isUrlExcludedByPaths('https://x.com/blogging', excluded)).toBe(false);
  });

  it('respects nested exclusions', () => {
    const excluded = new Set(['/blog/2026']);
    expect(isUrlExcludedByPaths('https://x.com/blog', excluded)).toBe(false);
    expect(isUrlExcludedByPaths('https://x.com/blog/post', excluded)).toBe(false);
    expect(isUrlExcludedByPaths('https://x.com/blog/2026/intro', excluded)).toBe(true);
  });

  it('returns false for an empty excluded set', () => {
    expect(isUrlExcludedByPaths('https://x.com/blog', new Set())).toBe(false);
  });
});

describe('subtreeHasExcludedDescendant', () => {
  it('detects descendant exclusions', () => {
    const root = buildPathTree([
      'https://x.com/blog/2026/a',
      'https://x.com/blog/2025/a',
      'https://x.com/docs/intro',
    ]);
    const blog = root.children.find((c) => c.name === 'blog')!;
    const excluded = new Set(['/blog/2026']);
    expect(subtreeHasExcludedDescendant(blog, excluded)).toBe(true);
    const docs = root.children.find((c) => c.name === 'docs')!;
    expect(subtreeHasExcludedDescendant(docs, excluded)).toBe(false);
  });
});
