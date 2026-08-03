import { describe, it, expect } from 'vitest';
import { staticPageMeta, articlePageMeta, BASE_URL } from './pageMeta';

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
