import { describe, it, expect } from 'vitest';
import {
  classifyByUrlPattern,
  classifyByHtml,
} from '../services/pageTypeDetector';

describe('classifyByUrlPattern', () => {
  it('detects homepage', () => {
    expect(classifyByUrlPattern('https://example.com/', 'example.com')).toBe('homepage');
    expect(classifyByUrlPattern('https://example.com', 'example.com')).toBe('homepage');
  });
  it('detects blog', () => {
    expect(classifyByUrlPattern('https://example.com/blog/post-1', 'example.com')).toBe('blog_post');
    expect(classifyByUrlPattern('https://example.com/news/article', 'example.com')).toBe('blog_post');
  });
  it('detects product', () => {
    expect(classifyByUrlPattern('https://example.com/products/widget', 'example.com')).toBe('product');
    expect(classifyByUrlPattern('https://example.com/shop/item', 'example.com')).toBe('product');
  });
  it('detects documentation', () => {
    expect(classifyByUrlPattern('https://example.com/docs/getting-started', 'example.com')).toBe('documentation');
    expect(classifyByUrlPattern('https://example.com/api/reference', 'example.com')).toBe('documentation');
  });
  it('detects utility', () => {
    expect(classifyByUrlPattern('https://example.com/contact', 'example.com')).toBe('utility');
    expect(classifyByUrlPattern('https://example.com/privacy-policy', 'example.com')).toBe('utility');
    expect(classifyByUrlPattern('https://example.com/terms', 'example.com')).toBe('utility');
  });
  it('falls back to informational', () => {
    expect(classifyByUrlPattern('https://example.com/about-us', 'example.com')).toBe('informational');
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
});
