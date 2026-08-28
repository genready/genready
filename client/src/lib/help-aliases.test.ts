import { describe, it, expect } from 'vitest';
import { HELP_KEY_ALIASES, resolveHelpKey } from './help-aliases';

describe('resolveHelpKey', () => {
  it('maps a display name to its published CMS slug', () => {
    expect(resolveHelpKey('HTTPS')).toBe('crawl-https-security');
    expect(resolveHelpKey('Site Map')).toBe('crawl-xml-sitemap');
    expect(resolveHelpKey('Loading Speed')).toBe('crawl-ttfb');
  });

  it('returns an unaliased metric unchanged', () => {
    expect(resolveHelpKey('Heading Structure')).toBe('Heading Structure');
    expect(resolveHelpKey('JavaScript Rendering Gap')).toBe('JavaScript Rendering Gap');
  });

  it('returns an already-resolved slug unchanged, so resolving twice is safe', () => {
    expect(resolveHelpKey('crawl-https-security')).toBe('crawl-https-security');
  });

  it('does not resolve through the prototype chain', () => {
    // Metric names are not a closed set - fixChecklist emits some straight
    // from model output. Without Object.hasOwn this returns a Function.
    expect(resolveHelpKey('constructor')).toBe('constructor');
    expect(resolveHelpKey('toString')).toBe('toString');
  });

  it('is exact, not fuzzy - casing must match the emitted metric name', () => {
    expect(resolveHelpKey('https')).toBe('https');
    expect(resolveHelpKey('Https')).toBe('Https');
  });
});

describe('HELP_KEY_ALIASES', () => {
  it('every target is a crawl-scoped slug, not another display name', () => {
    // A display-name target would mean the alias chains, and resolveHelpKey
    // deliberately resolves only one hop.
    for (const [name, target] of Object.entries(HELP_KEY_ALIASES)) {
      expect(target, `${name} should map to a slug`).toMatch(/^crawl-[a-z-]+$/);
    }
  });

  it('no alias target is itself an alias key, so one hop is always enough', () => {
    const keys = new Set(Object.keys(HELP_KEY_ALIASES));
    for (const target of Object.values(HELP_KEY_ALIASES)) {
      expect(keys.has(target)).toBe(false);
    }
  });
});
