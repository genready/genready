import { describe, it, expect } from 'vitest';
import { toDisplayUrl, toDisplayHostname } from './url-display';

describe('toDisplayHostname', () => {
  it('decodes a punycode hostname to Unicode', () => {
    expect(toDisplayHostname('xn--bcher-kva.de')).toBe('bücher.de');
  });

  it('leaves an ordinary ASCII hostname unchanged', () => {
    expect(toDisplayHostname('example.com')).toBe('example.com');
  });
});

describe('toDisplayUrl', () => {
  it('decodes a punycode IDN hostname to Unicode', () => {
    expect(toDisplayUrl('https://xn--bcher-kva.de/')).toBe('https://bücher.de/');
  });

  it('leaves an ordinary ASCII URL unchanged', () => {
    expect(toDisplayUrl('https://example.com/path?query=value')).toBe(
      'https://example.com/path?query=value',
    );
  });

  it('preserves path, query and port around a decoded hostname', () => {
    expect(toDisplayUrl('https://xn--bcher-kva.de:8443/shop?ref=1')).toBe(
      'https://bücher.de:8443/shop?ref=1',
    );
  });

  it('decodes only the punycode label in a mixed subdomain', () => {
    expect(toDisplayUrl('https://shop.xn--bcher-kva.de/')).toBe('https://shop.bücher.de/');
  });

  it('returns the input unchanged for an unparseable URL', () => {
    expect(toDisplayUrl('not a url')).toBe('not a url');
  });
});
