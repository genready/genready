import { describe, expect, it } from 'vitest';
import type { SiteAuditSummary } from '@shared/ee/auditSummary';
import { fixedMoreLine, pagesLabel } from './client-audit';

const withMore = (count: number, pages: number | null) =>
  ({ fixedInPeriodMore: { count, pages } }) as SiteAuditSummary;

describe('pagesLabel', () => {
  it('counts pages with the right grammar and says Site-wide for null', () => {
    expect(pagesLabel(1)).toBe('1 page');
    expect(pagesLabel(0)).toBe('0 pages');
    expect(pagesLabel(12)).toBe('12 pages');
    expect(pagesLabel(null)).toBe('Site-wide');
  });
});

describe('fixedMoreLine', () => {
  it('is empty when every fix is listed', () => {
    expect(fixedMoreLine(withMore(0, 0))).toBeNull();
    expect(fixedMoreLine(withMore(0, null))).toBeNull();
  });

  it('counts pages when no hidden rule is site-wide', () => {
    expect(fixedMoreLine(withMore(1, 1))).toBe('and 1 more page');
    expect(fixedMoreLine(withMore(5, 4))).toBe('and 4 more pages');
  });

  it('counts fixes when a hidden rule is site-wide', () => {
    expect(fixedMoreLine(withMore(1, null))).toBe('and 1 more fix');
    expect(fixedMoreLine(withMore(6, null))).toBe('and 6 more fixes');
  });
});
