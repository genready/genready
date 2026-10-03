import { describe, it, expect, vi } from 'vitest';

// combineEntitlements pulls in entitlementService -> unlockService -> ../db,
// which throws without DATABASE_URL. Mock it before importing (see
// entitlementService.test.ts for the same pattern).
vi.mock('../db', () => ({ db: {}, pool: {} }));

import { serializeReportForViewer } from '../services/reportSerializer';
import { getEntitlements } from '@shared/plans';

const rawReport = {
  id: 'r1',
  url: 'https://example.com',
  status: 'complete',
  finalScores: { overall: 72 },
  deterministicData: { crawlability_analysis: { score: 80 }, content_insights: { x: 1 } },
  readabilityMarkdown: '# Hello',
  cleanedHtml: '<p>Hello</p>',
  aiPromptResults: { q: 'a' },
  llmData: { recommendations: ['do x'] },
};

/**
 * Owner identifiers as they arrive from `SELECT *` on analysis_reports.
 * `sessionId` is the credential anonymous history is keyed on: anyone holding
 * it can call /api/my-reports with X-Session-Id and read the owner's whole scan
 * list. Reports are readable by UUID without auth, so neither identifier may
 * ever reach a viewer.
 */
const ownedReport = {
  ...rawReport,
  userId: 'user-0000-1111',
  sessionId: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4',
};

describe('serializeReportForViewer', () => {
  it('anonymous/free viewer keeps the full one-off report data', () => {
    const out = serializeReportForViewer(rawReport, new Set());
    expect(out.deterministicData).not.toBeNull();
    expect(out.deterministicData.crawlability_analysis).toEqual({ score: 80 });
    expect(out.readabilityMarkdown).toBe('# Hello');
    expect(out.aiPromptResults).toEqual({ q: 'a' });
  });

  it('anonymous/free viewer is locked out of the checklist, fix files and pdf', () => {
    const out = serializeReportForViewer(rawReport, new Set());
    expect([...out.meta.locked].sort()).toEqual(['fixChecklist', 'fixFiles', 'pdfExport']);
    expect(out.meta.fullReportGrant).toBe(false);
  });

  it('pro viewer is locked out of nothing', () => {
    const out = serializeReportForViewer(rawReport, getEntitlements('pro'));
    expect(out.meta.locked).toEqual([]);
  });

  it('does not mutate the input report', () => {
    const before = JSON.stringify(rawReport);
    serializeReportForViewer(rawReport, new Set());
    expect(JSON.stringify(rawReport)).toBe(before);
  });

  it('strips owner identifiers for every entitlement level', () => {
    for (const entitlements of [
      new Set<never>(),
      getEntitlements('pro'),
      getEntitlements('agency'),
    ]) {
      const out = serializeReportForViewer(ownedReport, entitlements);
      expect(out.sessionId).toBeUndefined();
      expect(out.userId).toBeUndefined();
    }
  });

  it('leaks no trace of the owner session id anywhere in the payload', () => {
    const serialized = JSON.stringify(serializeReportForViewer(ownedReport, new Set()));
    expect(serialized).not.toContain('a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4');
    expect(serialized).not.toContain('user-0000-1111');
  });

  it('does not mutate the owner identifiers on the input report', () => {
    serializeReportForViewer(ownedReport, new Set());
    expect(ownedReport.sessionId).toBe('a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4');
    expect(ownedReport.userId).toBe('user-0000-1111');
  });

  it('passes through the fullReportGrant meta flag', () => {
    const grantedOut = serializeReportForViewer(rawReport, new Set(), { fullReportGrant: true });
    expect(grantedOut.meta.fullReportGrant).toBe(true);

    const ungrantedOut = serializeReportForViewer(rawReport, new Set(), {
      fullReportGrant: false,
    });
    expect(ungrantedOut.meta.fullReportGrant).toBe(false);

    const omittedOut = serializeReportForViewer(rawReport, new Set());
    expect(omittedOut.meta.fullReportGrant).toBe(false);
  });
});
