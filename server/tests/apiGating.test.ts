import { describe, it, expect } from 'vitest';
import { getEntitlements } from '@shared/plans';
import { SECTION_FEATURES } from '@shared/reportSections';
import { apiReportEntitlements } from '../services/entitlementService';
import { gateApiReport } from '../utils/apiResponseGating';

/** Raw report row — only consumed by serializeReportForViewer for meta.locked. */
const rawReport = {
  id: 'r1',
  url: 'https://example.com',
  status: 'complete',
  finalScores: { overall: 72 },
  deterministicData: { ai_text_signals: { topTellPhrases: ['delve into the'] } },
  llmData: { recommendations: ['do x'] },
  aiPromptResults: { q: 'a' },
};

/** Fixture shaped like transformReportForApi output (scope: full). */
function makeTransformed() {
  return {
    reportId: 'r1',
    url: 'https://example.com',
    scope: 'full',
    status: 'completed',
    scores: {
      overall: 72,
      content: 68,
      crawlability: 80,
      details: {
        entity_ratio: { score: 6, wordCount: 900, verdict: 'warn' },
        ai_text: {
          score: 7,
          verdict: 'pass',
          confidence: 'high',
          aiFingerprint: 3,
          triggeredFamilies: 2,
          topTellPhrases: ['delve into the', 'in the realm of'],
          topTellWords: ['tapestry', 'multifaceted'],
        },
        robots_txt: { score: 18, blockedBots: [], verdict: 'pass' },
      },
    },
    recommendations: [
      { priority: 'high', category: 'content', title: 'Fix headings', description: 'Use one h1' },
    ],
    fixChecklist: [{ id: 'fix-1', title: 'Reduce AI-sounding phrasing' }],
    findings: [{ id: 'crawl.robots.ai_blocked~abc', ruleId: 'crawl.robots.ai_blocked' }],
  };
}

describe('gateApiReport', () => {
  it('an agent on Free gets the fix list and its top ten, not the page text', () => {
    const transformed = makeTransformed();
    const gated = gateApiReport(rawReport, transformed, apiReportEntitlements('free'));
    expect(gated.fixChecklist).toEqual(transformed.fixChecklist);
    expect(gated.findings).toEqual(transformed.findings);
    expect(gated.recommendations).toEqual(transformed.recommendations);
    expect(gated.locked).toEqual(['contentDetail']);
    expect(gated.scores.details.ai_text).not.toHaveProperty('topTellPhrases');
  });

  it('a WordPress scan without an account: no fix list, and a full locked manifest', () => {
    const gated = gateApiReport(rawReport, makeTransformed(), getEntitlements('free'));
    expect(gated.recommendations).toEqual([]);
    expect(gated.fixChecklist).toBeNull();
    expect(gated.locked).toContain('recommendations');
    expect(gated.locked).toContain('fixChecklist');
    expect(gated.locked).toContain('contentDetail');
    expect(gated.locked.length).toBeGreaterThan(0);
  });

  it('free plan: findings are locked with the checklist they come from', () => {
    const gated = gateApiReport(rawReport, makeTransformed(), getEntitlements('free'));
    expect(gated.findings).toBeNull();
    expect(gated.locked).toContain('fixChecklist');
  });

  it('pro plan: findings are returned alongside the checklist', () => {
    const transformed = makeTransformed();
    const gated = gateApiReport(rawReport, transformed, getEntitlements('pro'));
    expect(gated.findings).toEqual(transformed.findings);
  });

  it('free plan: strips verbatim tell phrases/words but keeps numeric ai_text signals', () => {
    const gated = gateApiReport(rawReport, makeTransformed(), getEntitlements('free'));
    const aiText = gated.scores.details.ai_text;
    expect(aiText).not.toHaveProperty('topTellPhrases');
    expect(aiText).not.toHaveProperty('topTellWords');
    expect(aiText.score).toBe(7);
    expect(aiText.verdict).toBe('pass');
    expect(aiText.confidence).toBe('high');
    expect(aiText.aiFingerprint).toBe(3);
    expect(aiText.triggeredFamilies).toBe(2);
  });

  it('free plan: leaves other open details untouched (scores stay visible)', () => {
    const gated = gateApiReport(rawReport, makeTransformed(), getEntitlements('free'));
    expect(gated.scores.overall).toBe(72);
    expect(gated.scores.content).toBe(68);
    expect(gated.scores.crawlability).toBe(80);
    expect(gated.scores.details.entity_ratio).toEqual({
      score: 6,
      wordCount: 900,
      verdict: 'warn',
    });
    expect(gated.scores.details.robots_txt).toEqual({
      score: 18,
      blockedBots: [],
      verdict: 'pass',
    });
  });

  it('pro plan: everything present, locked empty', () => {
    const transformed = makeTransformed();
    const gated = gateApiReport(rawReport, transformed, getEntitlements('pro'));
    expect(gated.locked).toEqual([]);
    expect(gated.recommendations).toEqual(transformed.recommendations);
    expect(gated.fixChecklist).toEqual(transformed.fixChecklist);
    expect(gated.scores.details.ai_text.topTellPhrases).toEqual([
      'delve into the',
      'in the realm of',
    ]);
    expect(gated.scores.details.ai_text.topTellWords).toEqual(['tapestry', 'multifaceted']);
  });

  it('agency plan: same as pro — full payload, locked empty', () => {
    const gated = gateApiReport(rawReport, makeTransformed(), getEntitlements('agency'));
    expect(gated.locked).toEqual([]);
    expect(gated.recommendations).toHaveLength(1);
    expect(gated.fixChecklist).toHaveLength(1);
    expect(gated.scores.details.ai_text).toHaveProperty('topTellPhrases');
  });

  it('tolerates responses without ai_text details (content/crawlability scopes)', () => {
    const transformed = makeTransformed();
    delete (transformed.scores.details as any).ai_text;
    const gated = gateApiReport(rawReport, transformed, getEntitlements('free'));
    expect(gated.locked).toContain('contentDetail');
    expect(gated.scores.details.entity_ratio.score).toBe(6);
  });

  it('never mutates the transformed input', () => {
    const transformed = makeTransformed();
    const before = JSON.stringify(transformed);
    gateApiReport(rawReport, transformed, getEntitlements('free'));
    expect(JSON.stringify(transformed)).toBe(before);
  });

  it('is independent of the web section map, which opens these sections', () => {
    expect(SECTION_FEATURES.recommendations).toBe('open');
    expect(SECTION_FEATURES.contentDetail).toBe('open');

    const gated = gateApiReport(rawReport, makeTransformed(), getEntitlements('free'));
    expect(gated.locked).toContain('recommendations');
    expect(gated.locked).toContain('contentDetail');
    expect(gated.recommendations).toEqual([]);
    expect(gated.scores.details.ai_text).not.toHaveProperty('topTellPhrases');
  });
});
