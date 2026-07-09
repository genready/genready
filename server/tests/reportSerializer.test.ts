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

describe('serializeReportForViewer', () => {
  it('anonymous/free viewer keeps the full one-off report data', () => {
    const out = serializeReportForViewer(rawReport, new Set());
    expect(out.deterministicData).not.toBeNull();
    expect(out.deterministicData.crawlability_analysis).toEqual({ score: 80 });
    expect(out.readabilityMarkdown).toBe('# Hello');
    expect(out.aiPromptResults).toEqual({ q: 'a' });
  });

  it('anonymous/free viewer is only locked out of the fix checklist and pdf', () => {
    const out = serializeReportForViewer(rawReport, new Set());
    expect([...out.meta.locked].sort()).toEqual(['fixChecklist', 'pdfExport']);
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
