import { describe, it, expect } from 'vitest';
import { isNoIndexPath } from '../static';

describe('print routes are never indexable', () => {
  it('noindexes both print document routes', () => {
    expect(isNoIndexPath('/print/report/abc')).toBe(true);
    expect(isNoIndexPath('/print/site-analysis/abc')).toBe(true);
  });

  it('is case-insensitive, because Express route matching is', () => {
    expect(isNoIndexPath('/Print/Report/abc')).toBe(true);
  });

  it('does not noindex public pages', () => {
    expect(isNoIndexPath('/pricing')).toBe(false);
  });
});
