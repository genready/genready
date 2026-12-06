import { describe, it, expect } from 'vitest';

import { combineEntitlements, SIGNED_IN_FEATURES } from '../services/entitlementService';

describe('combineEntitlements', () => {
  it('free + anonymous → empty', () => {
    expect(combineEntitlements('free', false).size).toBe(0);
  });
  it('free + signed in → the fix checklist only, never fix files', () => {
    const e = combineEntitlements('free', true);
    expect(e.has('report.fixChecklist')).toBe(true);
    expect(e.has('report.fixArtifacts')).toBe(false);
    expect(e.has('report.recommendations')).toBe(false);
    expect(e.has('report.pdfExport')).toBe(false);
    expect(e.has('api.fullResponse')).toBe(false);
    expect(e.size).toBe(1);
  });
  it('pro + signed in is the same as pro (the grant adds nothing)', () => {
    expect(combineEntitlements('pro', true)).toEqual(combineEntitlements('pro', false));
  });
  it('SIGNED_IN_FEATURES is the fix checklist only', () => {
    expect(SIGNED_IN_FEATURES).toEqual(['report.fixChecklist']);
  });
});
