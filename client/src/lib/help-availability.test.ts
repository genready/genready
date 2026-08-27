import { describe, it, expect } from 'vitest';
import { buildHelpKeySet, hasHelpFor } from './help-availability';

describe('buildHelpKeySet', () => {
  it('unions CMS keys with local keys', () => {
    const keys = buildHelpKeySet(['Site Map'], ['Schema Markup']);
    expect(keys.has('Site Map')).toBe(true);
    expect(keys.has('Schema Markup')).toBe(true);
    expect(keys.size).toBe(2);
  });

  it('falls back to local keys when the CMS list is undefined (in flight or failed)', () => {
    const keys = buildHelpKeySet(undefined, ['Schema Markup']);
    expect(keys.has('Schema Markup')).toBe(true);
    expect(keys.size).toBe(1);
  });

  it('falls back to local keys when the CMS list is empty', () => {
    const keys = buildHelpKeySet([], ['Schema Markup']);
    expect(keys.size).toBe(1);
  });

  it('does not double-count a key present in both sources', () => {
    const keys = buildHelpKeySet(['Schema Markup'], ['Schema Markup']);
    expect(keys.size).toBe(1);
  });
});

describe('hasHelpFor', () => {
  it('is true for a known key', () => {
    expect(hasHelpFor(new Set(['Schema Markup']), 'Schema Markup')).toBe(true);
  });

  it('is false for an unknown key', () => {
    expect(hasHelpFor(new Set(['Schema Markup']), 'Paywall')).toBe(false);
  });

  it('is exact, not fuzzy - casing must match the metric name as emitted', () => {
    expect(hasHelpFor(new Set(['Schema Markup']), 'schema markup')).toBe(false);
  });
});
