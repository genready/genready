import { describe, it, expect } from 'vitest';
import {
  normalizeUrl,
  isBinaryAsset,
  isSameDomain,
  stripTrackingParams,
} from '../services/spiderUrlUtils';

describe('normalizeUrl', () => {
  it('absolutizes relative URLs', () => {
    expect(normalizeUrl('/about', 'https://example.com/')).toBe('https://example.com/about');
  });

  it('strips fragment', () => {
    expect(normalizeUrl('https://example.com/page#section', 'https://example.com/')).toBe('https://example.com/page');
  });

  it('strips trailing slash except for root', () => {
    expect(normalizeUrl('https://example.com/page/', 'https://example.com/')).toBe('https://example.com/page');
    expect(normalizeUrl('https://example.com/', 'https://example.com/')).toBe('https://example.com/');
  });

  it('lowercases hostname', () => {
    expect(normalizeUrl('https://EXAMPLE.COM/Page', 'https://example.com/')).toBe('https://example.com/Page');
  });

  it('strips utm tracking params', () => {
    expect(normalizeUrl('https://example.com/page?utm_source=x&id=5', 'https://example.com/')).toBe('https://example.com/page?id=5');
  });

  it('returns null on invalid URL', () => {
    expect(normalizeUrl('javascript:alert(1)', 'https://example.com/')).toBe(null);
    expect(normalizeUrl('mailto:foo@bar.com', 'https://example.com/')).toBe(null);
  });

  it('strips multiple tracking params at once', () => {
    const out = normalizeUrl(
      'https://example.com/page?utm_source=x&utm_medium=y&fbclid=z&id=1',
      'https://example.com/'
    );
    expect(out).toBe('https://example.com/page?id=1');
  });
});

describe('isBinaryAsset', () => {
  it('detects binary extensions', () => {
    expect(isBinaryAsset('https://example.com/file.pdf')).toBe(true);
    expect(isBinaryAsset('https://example.com/img.jpg')).toBe(true);
    expect(isBinaryAsset('https://example.com/asset.css')).toBe(true);
    expect(isBinaryAsset('https://example.com/asset.js')).toBe(true);
  });

  it('returns false for HTML paths', () => {
    expect(isBinaryAsset('https://example.com/about')).toBe(false);
    expect(isBinaryAsset('https://example.com/blog/post')).toBe(false);
  });

  it('ignores query strings when detecting extensions', () => {
    expect(isBinaryAsset('https://example.com/file.pdf?v=1')).toBe(true);
  });
});

describe('isSameDomain', () => {
  it('matches exact hostname', () => {
    expect(isSameDomain('https://example.com/a', 'example.com')).toBe(true);
  });
  it('matches www variant', () => {
    expect(isSameDomain('https://www.example.com/a', 'example.com')).toBe(true);
  });
  it('rejects different hostname', () => {
    expect(isSameDomain('https://other.com/a', 'example.com')).toBe(false);
  });
  it('rejects subdomain', () => {
    expect(isSameDomain('https://blog.example.com/a', 'example.com')).toBe(false);
  });
});

describe('stripTrackingParams', () => {
  it('removes utm_*, fbclid, gclid', () => {
    const u = new URL('https://example.com/?utm_source=x&utm_medium=y&fbclid=z&id=1');
    stripTrackingParams(u);
    expect(u.search).toBe('?id=1');
  });

  it('is a no-op when no tracking params present', () => {
    const u = new URL('https://example.com/?id=1&page=2');
    stripTrackingParams(u);
    expect(u.search).toBe('?id=1&page=2');
  });
});
