import { describe, it, expect, vi } from 'vitest';

// Mock db before importing the service (db.ts throws without DATABASE_URL)
vi.mock('../db', () => ({ db: {}, pool: {} }));

import { combineEntitlements } from '../services/entitlementService';

describe('combineEntitlements', () => {
  it('free + no unlock → empty', () => {
    expect(combineEntitlements('free', false).size).toBe(0);
  });
  it('free + unlock → recommendations and fix artifacts only', () => {
    const e = combineEntitlements('free', true);
    expect(e.has('report.recommendations')).toBe(true);
    expect(e.has('report.fixArtifacts')).toBe(true);
    expect(e.has('report.pdfExport')).toBe(false);
    expect(e.has('api.fullResponse')).toBe(false);
  });
  it('pro + unlock is same as pro (grant adds nothing)', () => {
    expect(combineEntitlements('pro', true)).toEqual(combineEntitlements('pro', false));
  });
});
