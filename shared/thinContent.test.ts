import { describe, it, expect } from 'vitest';
import {
  getThinContentThreshold,
  thinContentImpact,
  DEFAULT_THIN_CONTENT_THRESHOLD,
} from './thinContent';

describe('getThinContentThreshold', () => {
  it('holds articles, blogs and news to the highest bar', () => {
    expect(getThinContentThreshold('article')).toBe(500);
    expect(getThinContentThreshold('blog_post')).toBe(500);
    expect(getThinContentThreshold('News Article')).toBe(500);
  });

  it('holds documentation and guides to 300', () => {
    for (const pt of ['documentation', 'docs', 'guide', 'tutorial', 'howto', 'how-to']) {
      expect(getThinContentThreshold(pt)).toBe(300);
    }
  });

  it('does not call a short homepage thin', () => {
    expect(getThinContentThreshold('homepage')).toBe(150);
    expect(getThinContentThreshold('home')).toBe(150);
    expect(getThinContentThreshold('landing_page')).toBe(150);
  });

  it('holds product pages to 200', () => {
    expect(getThinContentThreshold('product')).toBe(200);
  });

  it('matches case-insensitively, since page types arrive in mixed casing', () => {
    expect(getThinContentThreshold('ARTICLE')).toBe(500);
    expect(getThinContentThreshold('HomePage')).toBe(150);
  });

  it('falls back to the default for unknown and empty page types', () => {
    expect(getThinContentThreshold('Unknown')).toBe(DEFAULT_THIN_CONTENT_THRESHOLD);
    expect(getThinContentThreshold('')).toBe(DEFAULT_THIN_CONTENT_THRESHOLD);
  });
});

describe('thinContentImpact', () => {
  it('grades by the size of the shortfall, not the raw word count', () => {
    expect(thinContentImpact(250)).toBe('high');
    expect(thinContentImpact(400)).toBe('high');
    expect(thinContentImpact(100)).toBe('medium');
    expect(thinContentImpact(249)).toBe('medium');
    expect(thinContentImpact(1)).toBe('low');
    expect(thinContentImpact(99)).toBe('low');
  });
});
