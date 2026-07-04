import { describe, it, expect } from 'vitest';
import { SECTION_FEATURES, getLockedSections, type ReportSectionId } from '@shared/reportSections';
import { getEntitlements } from '@shared/plans';

describe('report section gating', () => {
  it('score sections are always open', () => {
    expect(SECTION_FEATURES.overallScore).toBe('open');
    expect(SECTION_FEATURES.categoryScores).toBe('open');
    expect(SECTION_FEATURES.subMetricScores).toBe('open');
    expect(SECTION_FEATURES.checkStatuses).toBe('open');
  });

  it('locks recommendation sections for a user with no entitlements', () => {
    const locked = getLockedSections(new Set());
    expect(locked).toContain('recommendations');
    expect(locked).toContain('fixChecklist');
    expect(locked).toContain('contentDetail');
    expect(locked).not.toContain('overallScore');
  });

  it('locks nothing recommendation-related for pro', () => {
    const locked = getLockedSections(getEntitlements('pro'));
    expect(locked).not.toContain('recommendations');
    expect(locked).not.toContain('fixChecklist');
    expect(locked).not.toContain('contentDetail');
  });
});
