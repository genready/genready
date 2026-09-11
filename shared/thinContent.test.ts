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

  // The page-type detector emits more than thirty types; the table used to
  // branch on four. Everything else fell through to the article-shaped 300,
  // so a 60-word contact page was reported as thin content - and the issue is
  // aggregated site-wide, so a catalogue site reported it on every listing.
  it.each([
    ['CollectionPage'],
    ['CategoryPage'],
    ['SearchResultsPage'],
    ['ContactPage'],
    ['CheckoutPage'],
    ['ProfilePage'],
    ['AboutPage'],
    ['FAQPage'],
    ['VideoObject'],
    ['Organization'],
    ['LocalBusiness'],
    ['Service'],
    ['JobPosting'],
    ['Event'],
    ['Person'],
    ['Podcast'],
    ['SoftwareApplication'],
  ])('does not hold %s to the article-shaped default', (pageType) => {
    expect(getThinContentThreshold(pageType)).toBeLessThan(DEFAULT_THIN_CONTENT_THRESHOLD);
  });

  it('keeps navigational pages to a low bar, since their links carry the value', () => {
    expect(getThinContentThreshold('CollectionPage')).toBeLessThanOrEqual(120);
    expect(getThinContentThreshold('CategoryPage')).toBeLessThanOrEqual(120);
    expect(getThinContentThreshold('SearchResultsPage')).toBeLessThanOrEqual(120);
  });

  it('keeps utility pages to the lowest bar', () => {
    expect(getThinContentThreshold('ContactPage')).toBeLessThanOrEqual(100);
    expect(getThinContentThreshold('CheckoutPage')).toBeLessThanOrEqual(100);
  });

  it('does not call a 60-word contact page thin', () => {
    expect(60).toBeGreaterThanOrEqual(getThinContentThreshold('ContactPage'));
  });

  it('still holds long-form prose to the highest bar', () => {
    for (const t of ['Article', 'BlogPosting', 'NewsArticle', 'TechArticle', 'ScholarlyArticle']) {
      expect(getThinContentThreshold(t)).toBe(500);
    }
  });

  it('still works with the lower-cased vocabulary the site analysis uses', () => {
    // siteAnalysisService classifies with its own lowercase type names.
    expect(getThinContentThreshold('homepage')).toBe(150);
    expect(getThinContentThreshold('landing')).toBe(150);
    expect(getThinContentThreshold('product')).toBe(200);
    expect(getThinContentThreshold('article')).toBe(500);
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
