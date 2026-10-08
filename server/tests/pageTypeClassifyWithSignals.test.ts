import { describe, it, expect } from 'vitest';
import { classifyWithSignals, computeTemplateTypes, urlShape } from '../services/pageTypeDetector';

describe('urlShape', () => {
  it('returns __slug__ for root-depth single-segment URLs', () => {
    expect(urlShape('https://x.com/foo')).toBe('__slug__');
    expect(urlShape('https://x.com/news-from-the-3rd-of-january')).toBe('__slug__');
  });

  it('returns __root__ for the homepage', () => {
    expect(urlShape('https://x.com/')).toBe('__root__');
  });

  it('includes depth and first segment for deeper URLs', () => {
    expect(urlShape('https://x.com/blog/post-1')).toBe('d2:blog');
    expect(urlShape('https://x.com/blog/2026/foo')).toBe('d3:blog');
  });

  it('strips leading 2-letter language code so localized URLs cluster together', () => {
    expect(urlShape('https://x.com/en/blog/foo')).toBe('d2:blog');
    expect(urlShape('https://x.com/fr/blog/foo')).toBe('d2:blog');
    expect(urlShape('https://x.com/en/foo')).toBe('__slug__');
  });

  it('strips locale variants like pt-BR and zh-Hant', () => {
    expect(urlShape('https://x.com/pt-BR/blog/foo')).toBe('d2:blog');
    expect(urlShape('https://x.com/zh-Hant/docs/setup')).toBe('d2:docs');
  });

  it('leaves a single-segment locale alone so a real /en page still shapes as a slug', () => {
    // /en with no following segment is ambiguous — could be content, not a
    // locale redirect. We conservatively do not strip in that case.
    expect(urlShape('https://x.com/en')).toBe('__slug__');
    expect(urlShape('https://x.com/en-US')).toBe('__slug__');
  });

  it('does not strip non-language-looking first segments', () => {
    expect(urlShape('https://x.com/blog/foo')).toBe('d2:blog');
    expect(urlShape('https://x.com/docs/foo')).toBe('d2:docs');
  });
});

describe('classifyWithSignals', () => {
  const base = { hostname: 'example.com' };

  it('short-circuits on utility URL pattern', () => {
    const r = classifyWithSignals({
      ...base,
      url: 'https://example.com/contact',
      inFeed: true, // should be ignored
    });
    expect(r.pageType).toBe('utility');
    expect(r.source).toBe('url-pattern');
  });

  it('short-circuits on homepage pattern', () => {
    const r = classifyWithSignals({ ...base, url: 'https://example.com/' });
    expect(r.pageType).toBe('homepage');
    expect(r.source).toBe('url-pattern');
  });

  it('feed membership wins over URL pattern', () => {
    const r = classifyWithSignals({
      ...base,
      url: 'https://example.com/top-10-ai-tools-for-sales-teams-in-2026',
      inFeed: true,
    });
    expect(r.pageType).toBe('blog_post');
    expect(r.source).toBe('feed');
    expect(r.confidence).toBeGreaterThan(0.9);
  });

  it('sitemap source name wins when no feed signal', () => {
    const r = classifyWithSignals({
      ...base,
      url: 'https://example.com/foo-bar-baz',
      sitemapSource: 'https://example.com/post-sitemap1.xml',
    });
    expect(r.pageType).toBe('blog_post');
    expect(r.source).toBe('sitemap-name');
  });

  it('sitemap product-sitemap.xml maps to product', () => {
    const r = classifyWithSignals({
      ...base,
      url: 'https://example.com/sku-1234',
      sitemapSource: 'https://example.com/product-sitemap.xml',
    });
    expect(r.pageType).toBe('product');
    expect(r.source).toBe('sitemap-name');
  });

  it('taxonomy sitemaps map to collection, judged by file name only', () => {
    for (const sitemapSource of [
      'https://example.com/category-sitemap.xml',
      'https://example.com/post_tag-sitemap.xml',
      'https://example.com/product_cat-sitemap.xml',
      'https://example.com/blog/category-sitemap.xml',
    ]) {
      const r = classifyWithSignals({
        url: 'https://example.com/x/some-topic',
        hostname: 'example.com',
        sitemapSource,
      });
      expect(r.pageType, sitemapSource).toBe('collection');
    }
  });

  it('still reads a blog host or directory from the sitemap URL', () => {
    for (const sitemapSource of [
      'https://blog.example.com/sitemap.xml',
      'https://example.com/news/sitemap.xml',
    ]) {
      const r = classifyWithSignals({
        url: 'https://x.example/a/b',
        hostname: 'x.example',
        sitemapSource,
      });
      expect(r.pageType, sitemapSource).toBe('blog_post');
    }
  });

  it('reads WordPress core taxonomy sitemaps as collections', () => {
    for (const sitemapSource of [
      'https://example.com/wp-sitemap-taxonomies-category-1.xml',
      'https://example.com/wp-sitemap-taxonomies-post_tag-1.xml',
    ]) {
      const r = classifyWithSignals({
        url: 'https://example.com/t/x',
        hostname: 'example.com',
        sitemapSource,
      });
      expect(r.pageType, sitemapSource).toBe('collection');
    }
    const posts = classifyWithSignals({
      url: 'https://example.com/a-post',
      hostname: 'example.com',
      sitemapSource: 'https://example.com/wp-sitemap-posts-post-1.xml',
    });
    expect(posts.pageType).toBe('blog_post');
  });

  it('HTML signal used when no feed / sitemap signal', () => {
    const html =
      '<html><head><meta property="og:type" content="article"></head><body><article>post</article></body></html>';
    const r = classifyWithSignals({
      ...base,
      url: 'https://example.com/something',
      html,
    });
    expect(r.pageType).toBe('blog_post');
    expect(r.source).toBe('html');
  });

  it('template propagation used as a fallback', () => {
    const r = classifyWithSignals({
      ...base,
      url: 'https://example.com/news-from-yesterday',
      templateType: 'blog_post',
    });
    expect(r.pageType).toBe('blog_post');
    expect(r.source).toBe('template');
  });

  it('falls through to URL pattern when no other signals fire', () => {
    const r = classifyWithSignals({
      ...base,
      url: 'https://example.com/blog/post-1',
    });
    expect(r.pageType).toBe('blog_post');
    expect(r.source).toBe('url-pattern');
  });

  it('refuses to template-propagate blog_post to short marketing slugs', () => {
    // Short unhyphenated root slug + blog_post template → should NOT propagate.
    const r = classifyWithSignals({
      ...base,
      url: 'https://example.com/about',
      templateType: 'blog_post',
    });
    expect(r.pageType).not.toBe('blog_post');
    expect(r.source).toBe('url-pattern');
  });

  it('still template-propagates blog_post to hyphenated root slugs', () => {
    const r = classifyWithSignals({
      ...base,
      url: 'https://example.com/news-from-the-3rd-of-january',
      templateType: 'blog_post',
    });
    expect(r.pageType).toBe('blog_post');
    expect(r.source).toBe('template');
  });

  it('allows template propagation for non-blog types regardless of slug shape', () => {
    // Documentation / product templates aren't subject to the marketing-slug guard.
    const r = classifyWithSignals({
      ...base,
      url: 'https://example.com/foo',
      templateType: 'product',
    });
    expect(r.pageType).toBe('product');
    expect(r.source).toBe('template');
  });

  it('unknown slug without signals defaults to informational', () => {
    const r = classifyWithSignals({
      ...base,
      url: 'https://example.com/some-random-slug',
    });
    expect(r.pageType).toBe('informational');
    expect(r.source).toBe('url-pattern');
  });
});

describe('computeTemplateTypes', () => {
  it('finds dominant type per shape with >= 2 samples and >= 50% agreement', () => {
    const sampled = [
      { url: 'https://x.com/news-a', pageType: 'blog_post' as const },
      { url: 'https://x.com/news-b', pageType: 'blog_post' as const },
      { url: 'https://x.com/news-c', pageType: 'blog_post' as const },
      { url: 'https://x.com/pricing', pageType: 'informational' as const },
      { url: 'https://x.com/blog/post', pageType: 'blog_post' as const },
      { url: 'https://x.com/blog/post2', pageType: 'blog_post' as const },
    ];
    const templates = computeTemplateTypes(sampled);
    expect(templates.get('__slug__')).toBe('blog_post');
    expect(templates.get('d2:blog')).toBe('blog_post');
  });

  it('ignores shapes with only one sample', () => {
    const sampled = [{ url: 'https://x.com/lone-slug', pageType: 'blog_post' as const }];
    const templates = computeTemplateTypes(sampled);
    expect(templates.size).toBe(0);
  });

  it('does not propagate "informational" as a template', () => {
    const sampled = [
      { url: 'https://x.com/a', pageType: 'informational' as const },
      { url: 'https://x.com/b', pageType: 'informational' as const },
      { url: 'https://x.com/c', pageType: 'informational' as const },
    ];
    const templates = computeTemplateTypes(sampled);
    expect(templates.has('__slug__')).toBe(false);
  });

  it('requires majority agreement', () => {
    const sampled = [
      { url: 'https://x.com/a', pageType: 'blog_post' as const },
      { url: 'https://x.com/b', pageType: 'product' as const },
      { url: 'https://x.com/c', pageType: 'documentation' as const },
    ];
    const templates = computeTemplateTypes(sampled);
    // No type hits 50% — but 'blog_post' is first at 1/3, which fails the 50% gate.
    expect(templates.has('__slug__')).toBe(false);
  });
});
