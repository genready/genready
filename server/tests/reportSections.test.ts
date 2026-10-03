import { describe, it, expect } from 'vitest';
import { SECTION_FEATURES, getLockedSections } from '@shared/reportSections';
import { getEntitlements } from '@shared/plans';

describe('report section gating', () => {
  it('score sections are always open', () => {
    expect(SECTION_FEATURES.overallScore).toBe('open');
    expect(SECTION_FEATURES.categoryScores).toBe('open');
    expect(SECTION_FEATURES.subMetricScores).toBe('open');
    expect(SECTION_FEATURES.checkStatuses).toBe('open');
  });

  it('the whole one-off report is open - only the checklist, fix files and pdf are gated', () => {
    expect(SECTION_FEATURES.recommendations).toBe('open');
    expect(SECTION_FEATURES.contentDetail).toBe('open');
    expect(SECTION_FEATURES.fixChecklist).toBe('report.fixChecklist');
    expect(SECTION_FEATURES.fixFiles).toBe('report.fixArtifacts');
  });

  it('a viewer with no entitlements loses the checklist, fix files and pdf export', () => {
    const locked = getLockedSections(new Set());
    expect([...locked].sort()).toEqual(['fixChecklist', 'fixFiles', 'pdfExport']);
  });

  it('a free viewer holding the checklist grant unlocks the checklist but not fix files', () => {
    const locked = getLockedSections(new Set(['report.fixChecklist'] as const));
    expect(locked).not.toContain('fixChecklist');
    expect(locked).toContain('fixFiles');
    expect(locked).toContain('pdfExport');
  });

  it('locks nothing recommendation-related for pro', () => {
    const locked = getLockedSections(getEntitlements('pro'));
    expect(locked).not.toContain('recommendations');
    expect(locked).not.toContain('fixChecklist');
    expect(locked).not.toContain('contentDetail');
    expect(locked).not.toContain('fixFiles');
  });
});
