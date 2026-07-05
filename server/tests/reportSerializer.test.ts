import { describe, it, expect, vi } from 'vitest';

// combineEntitlements pulls in entitlementService -> unlockService -> ../db,
// which throws without DATABASE_URL. Mock it before importing (see
// entitlementService.test.ts for the same pattern).
vi.mock('../db', () => ({ db: {}, pool: {} }));

import { serializeReportForViewer } from '../services/reportSerializer';
import { getEntitlements } from '@shared/plans';
import { combineEntitlements } from '../services/entitlementService';

const fullReport = {
  id: 'r1',
  url: 'https://example.com',
  status: 'complete',
  finalScores: { overall: 72, snapshot: { overall: 72, contentScore: 68, crawlabilityScore: 80 } },
  deterministicData: { secret: 'detail' },
  llmData: { recommendations: ['do x'] },
  aiPromptResults: { q: 'a' },
  extractedText: 'text',
  markdownContent: 'md',
  readabilityMarkdown: 'md2',
  readabilityStaticMarkdown: 'md3',
  screenshotUrl: '/s.png',
  createdAt: new Date(),
};

describe('serializeReportForViewer', () => {
  it('strips all gated blobs for empty entitlements but keeps scores', () => {
    const out = serializeReportForViewer(fullReport, new Set());
    expect(out.deterministicData).toBeNull();
    expect(out.llmData).toBeNull();
    expect(out.aiPromptResults).toBeNull();
    expect(out.extractedText).toBeNull();
    expect(out.markdownContent).toBeNull();
    expect(out.readabilityMarkdown).toBeNull();
    expect(out.readabilityStaticMarkdown).toBeNull();
    expect(out.finalScores.snapshot.overall).toBe(72);
    expect(out.meta.locked).toContain('recommendations');
    expect(out.meta.locked).toContain('contentDetail');
    expect(out.meta.fullReportGrant).toBe(false);
  });

  it('keeps everything for pro entitlements', () => {
    const out = serializeReportForViewer(fullReport, getEntitlements('pro'));
    expect(out.llmData).toEqual({ recommendations: ['do x'] });
    expect(out.meta.locked).toEqual([]);
  });

  it('unlock grant behaves like recommendations entitlement and flags the grant', () => {
    const out = serializeReportForViewer(fullReport, combineEntitlements('free', true), {
      fullReportGrant: true,
    });
    expect(out.llmData).toEqual({ recommendations: ['do x'] });
    expect(out.meta.locked).not.toContain('recommendations');
    expect(out.meta.locked).toContain('pdfExport');
    expect(out.meta.fullReportGrant).toBe(true);
  });

  it('never mutates the input report', () => {
    const before = JSON.stringify(fullReport);
    serializeReportForViewer(fullReport, new Set());
    expect(JSON.stringify(fullReport)).toBe(before);
  });
});
