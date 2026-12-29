import { describe, it, expect } from 'vitest';
import { staticPageMeta, articlePageMeta, BASE_URL, DEFAULT_OG_IMAGE } from './pageMeta';

describe('staticPageMeta', () => {
  it('gives every static public route its own canonical', () => {
    for (const path of [
      '/',
      '/pricing',
      '/support',
      '/privacy',
      '/terms',
      '/refund',
      '/docs/api',
      '/docs/mcp',
      '/wordpress',
      '/site-scans',
      '/ai-visibility',
      '/ai-bot-visits',
      '/how-the-score-works',
      '/bot',
      '/blog',
      '/help',
    ]) {
      const meta = staticPageMeta(path);
      expect(meta, `no meta for ${path}`).not.toBeNull();
      expect(meta!.canonical).toBe(`${BASE_URL}${path === '/' ? '' : path}`);
    }
  });

  it('gives the four pages that inherited the homepage canonical their own title', () => {
    const titles = ['/support', '/privacy', '/terms', '/refund'].map(
      (p) => staticPageMeta(p)!.title,
    );
    expect(new Set(titles).size).toBe(4);
    for (const t of titles) expect(t).toContain('GenReady');
  });

  it('marks static pages indexable', () => {
    expect(staticPageMeta('/pricing')!.robots).toBe('index, follow');
  });

  it('returns null for an unknown path', () => {
    expect(staticPageMeta('/dashboard')).toBeNull();
  });
});

describe('articlePageMeta', () => {
  it('builds a category-correct canonical and an article og type', () => {
    const meta = articlePageMeta({
      slug: 'llms-txt',
      title: 'What is llms.txt',
      excerpt: 'A primer.',
      category: 'blog',
    });
    expect(meta.canonical).toBe(`${BASE_URL}/blog/llms-txt`);
    expect(meta.title).toBe('What is llms.txt | GenReady');
    expect(meta.description).toBe('A primer.');
    expect(meta.ogType).toBe('article');
  });

  it('falls back to a derived description when the excerpt is missing', () => {
    const meta = articlePageMeta({ slug: 'x', title: 'Title X', excerpt: null, category: 'help' });
    expect(meta.description.length).toBeGreaterThan(0);
    expect(meta.canonical).toBe(`${BASE_URL}/help/x`);
  });
});

describe('og:image', () => {
  it('gives every static page an absolute default image', () => {
    for (const path of ['/', '/pricing', '/blog', '/help']) {
      const meta = staticPageMeta(path)!;
      expect(meta.ogImage, `no ogImage for ${path}`).toBe(`${BASE_URL}${DEFAULT_OG_IMAGE}`);
    }
  });

  it('points an article at the PNG twin of its featured SVG', () => {
    const meta = articlePageMeta({
      slug: 'nlweb',
      title: 'NLWeb',
      excerpt: 'x',
      category: 'blog',
      featuredImage: '/uploads/articles/nlweb-endpoints.svg',
    });
    // Social crawlers do not rasterize SVG, so the card must use the PNG.
    expect(meta.ogImage).toBe(`${BASE_URL}/uploads/articles/nlweb-endpoints.png`);
  });

  it('keeps a raster featured image as-is, made absolute', () => {
    const meta = articlePageMeta({
      slug: 'a',
      title: 'A',
      excerpt: 'x',
      category: 'blog',
      featuredImage: '/uploads/articles/photo.jpg',
    });
    expect(meta.ogImage).toBe(`${BASE_URL}/uploads/articles/photo.jpg`);
  });

  it('leaves an already-absolute featured image untouched', () => {
    const meta = articlePageMeta({
      slug: 'a',
      title: 'A',
      excerpt: 'x',
      category: 'blog',
      featuredImage: 'https://cdn.example.com/hero.png',
    });
    expect(meta.ogImage).toBe('https://cdn.example.com/hero.png');
  });

  it('falls back to the default image when an article has none', () => {
    const meta = articlePageMeta({ slug: 'a', title: 'A', excerpt: null, category: 'blog' });
    expect(meta.ogImage).toBe(`${BASE_URL}${DEFAULT_OG_IMAGE}`);
  });
});
