import { describe, it, expect } from 'vitest';
import { classifyByUrlPattern, classifyByHtml } from '../services/pageTypeDetector';

describe('classifyByUrlPattern', () => {
  it('detects homepage', () => {
    expect(classifyByUrlPattern('https://example.com/', 'example.com')).toBe('homepage');
    expect(classifyByUrlPattern('https://example.com', 'example.com')).toBe('homepage');
  });
  it('detects blog', () => {
    expect(classifyByUrlPattern('https://example.com/blog/post-1', 'example.com')).toBe(
      'blog_post',
    );
    expect(classifyByUrlPattern('https://example.com/news/article', 'example.com')).toBe(
      'blog_post',
    );
  });
  it('detects product', () => {
    expect(classifyByUrlPattern('https://example.com/products/widget', 'example.com')).toBe(
      'product',
    );
    expect(classifyByUrlPattern('https://example.com/shop/item', 'example.com')).toBe('product');
  });
  it('detects documentation', () => {
    expect(classifyByUrlPattern('https://example.com/docs/getting-started', 'example.com')).toBe(
      'documentation',
    );
    expect(classifyByUrlPattern('https://example.com/api/reference', 'example.com')).toBe(
      'documentation',
    );
  });
  it('detects utility', () => {
    expect(classifyByUrlPattern('https://example.com/contact', 'example.com')).toBe('utility');
    expect(classifyByUrlPattern('https://example.com/privacy-policy', 'example.com')).toBe(
      'utility',
    );
    expect(classifyByUrlPattern('https://example.com/terms', 'example.com')).toBe('utility');
  });
  it('falls back to informational', () => {
    expect(classifyByUrlPattern('https://example.com/about-us', 'example.com')).toBe(
      'informational',
    );
  });
});

describe('classifyByHtml', () => {
  it('identifies blog_post from <article> tag', () => {
    const html = '<html><body><article>Long post content</article></body></html>';
    expect(classifyByHtml(html, 'https://example.com/p/1', 'example.com')).toBe('blog_post');
  });

  it('identifies blog_post from Article schema', () => {
    const html = `<html><body><script type="application/ld+json">
      {"@type": "Article", "headline": "Hi"}
    </script></body></html>`;
    expect(classifyByHtml(html, 'https://example.com/p/1', 'example.com')).toBe('blog_post');
  });

  it('identifies product from Product schema', () => {
    const html = `<html><body><script type="application/ld+json">
      {"@type": "Product", "name": "Widget"}
    </script></body></html>`;
    expect(classifyByHtml(html, 'https://example.com/p/1', 'example.com')).toBe('product');
  });

  it('falls back to URL pattern when HTML gives no signal', () => {
    const html = '<html><body><div>nothing</div></body></html>';
    expect(classifyByHtml(html, 'https://example.com/contact', 'example.com')).toBe('utility');
  });

  it('utility URL with <article> tag stays utility (not blog_post)', () => {
    const html = '<html><body><article>text</article></body></html>';
    expect(classifyByHtml(html, 'https://example.com/privacy', 'example.com')).toBe('utility');
  });

  it('identifies blog_post from og:type=article', () => {
    const html =
      '<html><head><meta property="og:type" content="article"></head><body><p>hi</p></body></html>';
    expect(classifyByHtml(html, 'https://example.com/some-slug', 'example.com')).toBe('blog_post');
  });

  it('identifies blog_post from article:published_time meta', () => {
    const html =
      '<html><head><meta property="article:published_time" content="2026-04-01"></head><body>x</body></html>';
    expect(classifyByHtml(html, 'https://example.com/some-slug', 'example.com')).toBe('blog_post');
  });

  it('identifies blog_post from long-form content + heading structure', () => {
    const body = 'Lorem ipsum '.repeat(200); // ~2400 chars
    const html = `<html><body><main>
      <h1>Long article</h1>
      ${body}
      <h2>Section one</h2>
      ${body}
      <h2>Section two</h2>
      ${body}
    </main></body></html>`;
    expect(classifyByHtml(html, 'https://example.com/some-deep-slug', 'example.com')).toBe(
      'blog_post',
    );
  });

  it('does not promote short content to blog_post via the long-form heuristic', () => {
    const html = `<html><body><main>
      <h1>Hi</h1>
      <p>Short page with nothing much on it.</p>
    </main></body></html>`;
    expect(classifyByHtml(html, 'https://example.com/tiny', 'example.com')).toBe('informational');
  });

  it('long-form heuristic does not override utility URL pattern', () => {
    const body = 'Lorem ipsum '.repeat(200);
    const html = `<html><body><main>
      <h1>Terms</h1>
      ${body}
      <h2>Section</h2>${body}
      <h2>Two</h2>${body}
    </main></body></html>`;
    expect(classifyByHtml(html, 'https://example.com/terms', 'example.com')).toBe('utility');
  });
});

describe('classifyByHtml - collection and tool pages', () => {
  const ld = (graph: unknown[]) =>
    `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@graph': graph })}</script>`;
  // Yoast sets og:type=article on almost every page, archives included.
  const yoast = '<meta property="og:type" content="article">';

  it('reads a JSON-LD CollectionPage as a collection, even with og:type=article', () => {
    const html = `<html><head>${yoast}${ld([
      { '@type': 'CollectionPage' },
      { '@type': 'BreadcrumbList' },
      { '@type': 'WebSite' },
    ])}</head><body></body></html>`;
    expect(classifyByHtml(html, 'https://hdrobots.com/c/talking-avatars', 'hdrobots.com')).toBe(
      'collection',
    );
  });

  it('reads a SearchResultsPage as a collection', () => {
    const html = `<html><head>${ld([{ '@type': 'SearchResultsPage' }])}</head></html>`;
    expect(classifyByHtml(html, 'https://example.com/search', 'example.com')).toBe('collection');
  });

  it('reads a CollectionPage that also lists products as a collection', () => {
    const html = `<html><head>${ld([{ '@type': 'CollectionPage' }, { '@type': 'Product' }])}</head></html>`;
    expect(classifyByHtml(html, 'https://shop.example/c/shoes', 'shop.example')).toBe('collection');
  });

  it('does not treat a bare ItemList as a collection', () => {
    const html = `<html><head>${ld([{ '@type': 'Article' }, { '@type': 'ItemList' }])}</head></html>`;
    expect(classifyByHtml(html, 'https://example.com/best-tools', 'example.com')).toBe('blog_post');
  });

  it('reads a SoftwareApplication page as a product, even with og:type=article', () => {
    const html = `<html><head>${yoast}${ld([{ '@type': 'WebPage' }])}<script type="application/ld+json">{"@type":"SoftwareApplication","name":"SocialBu"}</script></head></html>`;
    expect(classifyByHtml(html, 'https://hdrobots.com/ai-tools/socialbu', 'hdrobots.com')).toBe(
      'product',
    );
  });

  it('still reads a plain Yoast post as a blog post', () => {
    const html = `<html><head>${yoast}${ld([{ '@type': 'WebPage' }, { '@type': 'Article' }])}</head></html>`;
    expect(classifyByHtml(html, 'https://example.com/my-post', 'example.com')).toBe('blog_post');
  });

  it('keeps the root a homepage whatever its schema says', () => {
    const html = `<html><head>${ld([{ '@type': 'SoftwareApplication' }, { '@type': 'CollectionPage' }])}</head></html>`;
    expect(classifyByHtml(html, 'https://saas.example/', 'saas.example')).toBe('homepage');
  });

  it('lets an article with an app block stay an article', () => {
    const html = `<html><head>${ld([{ '@type': 'TechArticle' }, { '@type': 'SoftwareApplication' }])}</head></html>`;
    expect(classifyByHtml(html, 'https://example.com/guide/setup', 'example.com')).toBe(
      'blog_post',
    );
  });
});
