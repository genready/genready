import { describe, it, expect } from 'vitest';
import { detectLlmsTxtDiscovery } from '../services/siteChecks/llmsTxtDiscovery';

const BASE = 'https://example.com/';

describe('detectLlmsTxtDiscovery', () => {
  it('finds describedby and markdown alternate in HTML link elements', () => {
    const html = `<html><head>
      <link rel="alternate" type="text/markdown" href="/index.md">
      <link rel="describedby" href="/docs/llms.txt">
    </head><body></body></html>`;

    const result = detectLlmsTxtDiscovery({ html, linkHeader: null, baseUrl: BASE });
    expect(result.describedByUrl).toBe('https://example.com/docs/llms.txt');
    expect(result.markdownAlternateUrl).toBe('https://example.com/index.md');
  });

  it('parses the Link: header form given in the spec', () => {
    // Verbatim from https://llmstxt.org/
    const linkHeader =
      '</docs/page.html.md>; rel="alternate"; type="text/markdown", </docs/llms.txt>; rel="describedby"';

    const result = detectLlmsTxtDiscovery({ html: null, linkHeader, baseUrl: BASE });
    expect(result.describedByUrl).toBe('https://example.com/docs/llms.txt');
    expect(result.markdownAlternateUrl).toBe('https://example.com/docs/page.html.md');
  });

  it('ignores an alternate link that is not text/markdown', () => {
    const html = '<link rel="alternate" type="application/rss+xml" href="/feed.xml">';
    const result = detectLlmsTxtDiscovery({ html, linkHeader: null, baseUrl: BASE });
    expect(result.markdownAlternateUrl).toBeNull();
  });

  it('handles attributes in any order and single quotes', () => {
    const html = `<link href='/llms.txt' rel='describedby'>`;
    const result = detectLlmsTxtDiscovery({ html, linkHeader: null, baseUrl: BASE });
    expect(result.describedByUrl).toBe('https://example.com/llms.txt');
  });

  it('resolves absolute hrefs unchanged', () => {
    const html = '<link rel="describedby" href="https://cdn.example.com/llms.txt">';
    const result = detectLlmsTxtDiscovery({ html, linkHeader: null, baseUrl: BASE });
    expect(result.describedByUrl).toBe('https://cdn.example.com/llms.txt');
  });

  it('prefers the HTML link element over the header when both are present', () => {
    const html = '<link rel="describedby" href="/from-html/llms.txt">';
    const linkHeader = '</from-header/llms.txt>; rel="describedby"';
    const result = detectLlmsTxtDiscovery({ html, linkHeader, baseUrl: BASE });
    expect(result.describedByUrl).toBe('https://example.com/from-html/llms.txt');
  });

  it('returns nulls when nothing is declared', () => {
    const result = detectLlmsTxtDiscovery({
      html: '<html><head><title>x</title></head></html>',
      linkHeader: null,
      baseUrl: BASE,
    });
    expect(result.describedByUrl).toBeNull();
    expect(result.markdownAlternateUrl).toBeNull();
  });

  it('tolerates a malformed href without throwing', () => {
    // Resolves as a relative path rather than throwing; the fetch that follows
    // simply 404s. What matters is that a broken page cannot crash the check.
    const html = '<link rel="describedby" href="::not a url::">';
    expect(() => detectLlmsTxtDiscovery({ html, linkHeader: null, baseUrl: BASE })).not.toThrow();
  });

  it('returns null for an href that cannot resolve at all', () => {
    const html = '<link rel="describedby" href="">';
    const result = detectLlmsTxtDiscovery({ html, linkHeader: null, baseUrl: 'not-a-base' });
    expect(result.describedByUrl).toBeNull();
  });

  it('matches rel values case-insensitively and among multiple rel tokens', () => {
    const html = '<link rel="DescribedBy alternate" href="/llms.txt">';
    const result = detectLlmsTxtDiscovery({ html, linkHeader: null, baseUrl: BASE });
    expect(result.describedByUrl).toBe('https://example.com/llms.txt');
  });

  it('scans unterminated <link tags in linear time', () => {
    const html = '<link '.repeat(100_000);
    const started = Date.now();
    const result = detectLlmsTxtDiscovery({ html, linkHeader: null, baseUrl: BASE });
    expect(Date.now() - started).toBeLessThan(200);
    expect(result.describedByUrl).toBeNull();
    expect(result.markdownAlternateUrl).toBeNull();
  });

  it('still finds a link element that follows a broken one', () => {
    const html = '<link rel="x" <link rel="describedby" href="/llms.txt">';
    const result = detectLlmsTxtDiscovery({ html, linkHeader: null, baseUrl: BASE });
    expect(result.describedByUrl).toBe('https://example.com/llms.txt');
  });
});
