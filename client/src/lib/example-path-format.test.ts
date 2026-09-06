import { describe, it, expect } from 'vitest';
import { toDisplayPath, formatExamplePath } from './example-path-format';

describe('toDisplayPath', () => {
  it('reduces an absolute URL to its pathname', () => {
    expect(toDisplayPath('https://example.com/blog/post')).toBe('/blog/post');
  });

  it('drops the query and hash, which never identify the page in this list', () => {
    expect(toDisplayPath('https://example.com/blog/post?utm=x#top')).toBe('/blog/post');
  });

  it('keeps the homepage as a slash rather than an empty label', () => {
    expect(toDisplayPath('https://example.com/')).toBe('/');
  });

  it('passes an unparseable value through unchanged', () => {
    expect(toDisplayPath('not a url')).toBe('not a url');
  });
});

describe('formatExamplePath', () => {
  it('leaves a path that already fits alone', () => {
    expect(formatExamplePath('https://example.com/about', 36)).toBe('/about');
  });

  it('collapses the middle segments, keeping the identifying last one whole', () => {
    const out = formatExamplePath(
      'https://example.com/blog/2026/03/why-thin-content-hurts-you',
      36,
    );
    expect(out).toBe('/blog/…/why-thin-content-hurts-you');
    expect(out.length).toBeLessThanOrEqual(36);
  });

  it('keeps the section prefix when the slug itself is the overflow', () => {
    const out = formatExamplePath(
      'https://example.com/blog/2026/03/why-thin-content-hurts-your-rankings-7',
      36,
    );
    expect(out.length).toBeLessThanOrEqual(36);
    // The section survives, and so do both ends of the slug.
    expect(out.startsWith('/blog/…/')).toBe(true);
    expect(out).toContain('why-thin');
    expect(out.endsWith('-7')).toBe(true);
  });

  it('middle-truncates when even first-and-last will not fit', () => {
    const out = formatExamplePath(
      'https://example.com/documentation-portal/an-extremely-long-terminal-slug-here',
      30,
    );
    expect(out.length).toBeLessThanOrEqual(30);
    expect(out).toContain('…');
    // The tail is the identifying half, so it survives.
    expect(out.endsWith('slug-here')).toBe(true);
  });

  it('never truncates the homepage', () => {
    expect(formatExamplePath('https://example.com/', 4)).toBe('/');
  });
});
