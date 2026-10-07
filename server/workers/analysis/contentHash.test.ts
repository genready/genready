import { describe, it, expect } from 'vitest';
import { computeContentHash } from './contentHash';

const page = (head = '', body = '<p>Port of Rotterdam handled 438.8 million tonnes.</p>') =>
  `<!doctype html><html><head><title>Port</title>${head}</head><body>${body}</body></html>`;

const LD =
  '<script type="application/ld+json">{"@context":"https://schema.org","@type":"Article","headline":"Port"}</script>';

describe('computeContentHash', () => {
  it('ignores scripts and styles that change on every request', () => {
    expect(
      computeContentHash(page('<script>window.__BUILD="a1"</script><style>.x{}</style>')),
    ).toBe(computeContentHash(page('<script>window.__BUILD="b2"</script><style>.y{}</style>')));
  });

  // Adding JSON-LD is the fix we recommend for missing schema. When the hash
  // dropped it, the re-scan was served from cache and still said "missing".
  it('treats added structured data as a change', () => {
    expect(computeContentHash(page(LD))).not.toBe(computeContentHash(page()));
  });

  it('treats edited structured data as a change', () => {
    expect(computeContentHash(page(LD))).not.toBe(
      computeContentHash(page(LD.replace('"Article"', '"NewsArticle"'))),
    );
  });

  it('matches JSON-LD however the type attribute is written', () => {
    const single = LD.replace('type="application/ld+json"', "type='application/ld+json'");
    const extra = LD.replace('type="application/ld+json"', 'id="ld" type="application/ld+json"');
    expect(computeContentHash(page(single))).not.toBe(computeContentHash(page()));
    expect(computeContentHash(page(extra))).not.toBe(computeContentHash(page()));
  });

  it('does not care how the JSON-LD is indented', () => {
    const pretty = LD.replace('{"@context"', '{\n  "@context"').replace(',"@type"', ',\n  "@type"');
    expect(computeContentHash(page(pretty))).toBe(computeContentHash(page(LD)));
  });

  it('still ignores a nonce on the JSON-LD tag', () => {
    const a = LD.replace('<script ', '<script nonce="abc" ');
    const b = LD.replace('<script ', '<script nonce="xyz" ');
    expect(computeContentHash(page(a))).toBe(computeContentHash(page(b)));
  });
});
