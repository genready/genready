import { describe, it, expect } from 'vitest';
import { extractSitemapUrls, isSitemapIndex } from '../services/sitemapParser';

describe('extractSitemapUrls', () => {
  it('parses a simple urlset', () => {
    const xml = `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
      <url><loc>https://example.com/</loc></url>
      <url><loc>https://example.com/about</loc><lastmod>2026-01-01</lastmod></url>
    </urlset>`;
    const result = extractSitemapUrls(xml);
    expect(result.urls).toEqual(['https://example.com/', 'https://example.com/about']);
    expect(result.isIndex).toBe(false);
  });

  it('handles sitemap index', () => {
    const xml = `<?xml version="1.0"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
      <sitemap><loc>https://example.com/sitemap-1.xml</loc></sitemap>
      <sitemap><loc>https://example.com/sitemap-2.xml</loc></sitemap>
    </sitemapindex>`;
    const result = extractSitemapUrls(xml);
    expect(result.isIndex).toBe(true);
    expect(result.sitemapUrls).toEqual([
      'https://example.com/sitemap-1.xml',
      'https://example.com/sitemap-2.xml',
    ]);
  });

  it('returns empty arrays on invalid XML', () => {
    const result = extractSitemapUrls('<not xml');
    expect(result.urls).toEqual([]);
    expect(result.sitemapUrls).toEqual([]);
  });

  it('dedupes trailing-slash variants', () => {
    const xml = `<?xml version="1.0"?><urlset>
      <url><loc>https://example.com/a</loc></url>
      <url><loc>https://example.com/a/</loc></url>
      <url><loc>https://example.com/a</loc></url>
    </urlset>`;
    const result = extractSitemapUrls(xml);
    expect(result.urls.length).toBe(1);
    expect(result.urls[0]).toBe('https://example.com/a');
  });

  it('isSitemapIndex detects <sitemapindex>', () => {
    expect(isSitemapIndex('<sitemapindex></sitemapindex>')).toBe(true);
    expect(isSitemapIndex('<urlset></urlset>')).toBe(false);
  });

  it('handles single url entry (not array)', () => {
    const xml = `<?xml version="1.0"?><urlset>
      <url><loc>https://example.com/only</loc></url>
    </urlset>`;
    const result = extractSitemapUrls(xml);
    expect(result.urls).toEqual(['https://example.com/only']);
  });

  it('extracts lastmod and changefreq into entries', () => {
    const xml = `<?xml version="1.0"?><urlset>
      <url>
        <loc>https://example.com/a</loc>
        <lastmod>2026-03-01</lastmod>
        <changefreq>weekly</changefreq>
      </url>
      <url>
        <loc>https://example.com/b</loc>
        <lastmod>2026-04-02</lastmod>
      </url>
      <url>
        <loc>https://example.com/c</loc>
      </url>
    </urlset>`;
    const result = extractSitemapUrls(xml);
    expect(result.entries).toHaveLength(3);
    expect(result.entries[0]).toEqual({
      url: 'https://example.com/a',
      lastmod: '2026-03-01',
      changefreq: 'weekly',
    });
    expect(result.entries[1]).toEqual({
      url: 'https://example.com/b',
      lastmod: '2026-04-02',
      changefreq: undefined,
    });
    expect(result.entries[2]).toEqual({
      url: 'https://example.com/c',
      lastmod: undefined,
      changefreq: undefined,
    });
  });

  it('ignores invalid changefreq values', () => {
    const xml = `<?xml version="1.0"?><urlset>
      <url>
        <loc>https://example.com/x</loc>
        <changefreq>sometimes</changefreq>
      </url>
    </urlset>`;
    const result = extractSitemapUrls(xml);
    expect(result.entries[0].changefreq).toBeUndefined();
  });

  it('normalizes uppercase changefreq', () => {
    const xml = `<?xml version="1.0"?><urlset>
      <url>
        <loc>https://example.com/y</loc>
        <changefreq>Daily</changefreq>
      </url>
    </urlset>`;
    const result = extractSitemapUrls(xml);
    expect(result.entries[0].changefreq).toBe('daily');
  });
});
