import { describe, it, expect } from 'vitest';
import {
  extractExtCategory,
  detectExtCategories,
  buildPathTree,
  computeEffectiveInclusion,
  isUrlIncludedByPaths,
  subtreeHasMixedState,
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

describe('computeEffectiveInclusion', () => {
  it('defaults everything to included', () => {
    expect(computeEffectiveInclusion('/blog', new Set(), new Set())).toBe(true);
  });

  it('ancestor exclusion cascades to descendants', () => {
    const excluded = new Set(['/blog']);
    expect(computeEffectiveInclusion('/blog', excluded, new Set())).toBe(false);
    expect(computeEffectiveInclusion('/blog/post', excluded, new Set())).toBe(false);
  });

  it('deeper include rule overrides a shallower exclude', () => {
    const excluded = new Set(['/profession']);
    const included = new Set(['/profession/architect']);
    expect(computeEffectiveInclusion('/profession', excluded, included)).toBe(false);
    expect(computeEffectiveInclusion('/profession/accountant', excluded, included)).toBe(false);
    expect(computeEffectiveInclusion('/profession/architect', excluded, included)).toBe(true);
    expect(
      computeEffectiveInclusion('/profession/architect/resume', excluded, included),
    ).toBe(true);
  });

  it('deeper exclude rule overrides a shallower include', () => {
    const included = new Set(['/docs']);
    const excluded = new Set(['/docs/draft']);
    expect(computeEffectiveInclusion('/docs', excluded, included)).toBe(true);
    expect(computeEffectiveInclusion('/docs/intro', excluded, included)).toBe(true);
    expect(computeEffectiveInclusion('/docs/draft', excluded, included)).toBe(false);
    expect(computeEffectiveInclusion('/docs/draft/post', excluded, included)).toBe(false);
  });

  it('does not match sibling prefixes', () => {
    const excluded = new Set(['/blog']);
    expect(computeEffectiveInclusion('/blogging', excluded, new Set())).toBe(true);
  });
});

describe('isUrlIncludedByPaths', () => {
  it('delegates to computeEffectiveInclusion', () => {
    const excluded = new Set(['/profession']);
    const included = new Set(['/profession/architect']);
    expect(
      isUrlIncludedByPaths('https://x.com/profession/architect', excluded, included),
    ).toBe(true);
    expect(
      isUrlIncludedByPaths('https://x.com/profession/accountant', excluded, included),
    ).toBe(false);
  });
});

describe('subtreeHasMixedState', () => {
  it('detects descendants with a different effective state', () => {
    const root = buildPathTree([
      'https://x.com/profession/accountant',
      'https://x.com/profession/architect',
      'https://x.com/profession/animator',
    ]);
    const profession = root.children.find((c) => c.name === 'profession')!;
    const excluded = new Set(['/profession']);
    const included = new Set(['/profession/architect']);
    // Node is excluded, but /profession/architect is included → mixed.
    expect(subtreeHasMixedState(profession, excluded, included, false)).toBe(true);
  });

  it('returns false when subtree state matches the node', () => {
    const root = buildPathTree(['https://x.com/docs/a', 'https://x.com/docs/b']);
    const docs = root.children.find((c) => c.name === 'docs')!;
    expect(subtreeHasMixedState(docs, new Set(), new Set(), true)).toBe(false);
  });
});
