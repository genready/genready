import { describe, it, expect } from 'vitest';
import {
  recalculateCrawlabilityWithExtractableContent,
  type CrawlabilityReport,
} from '../services/crawlabilityAnalysis';

// Scores well below the 100 cap, so a deduction shows in full.
const REPORT = {
  httpsAnalysis: { status: 'Pass', message: '', recommendation: null },
  robotsAnalysis: {
    status: 'Pass',
    message: '',
    recommendation: null,
    isAccessible: true,
    blockedGenerativeAgents: [],
    robotsUrl: '',
  },
  llmTxtAnalysis: {
    status: 'Fail',
    message: '',
    recommendation: null,
    isPresent: false,
    blocksLLMs: false,
  },
  sitemapAnalysis: {
    status: 'Fail',
    message: '',
    recommendation: null,
    sitemapUrl: null,
    isAccessibleAndValid: false,
  },
  schemaAnalysis: { status: 'Pass', message: '', recommendation: null, detectedSchemas: [] },
  wafAnalysis: { status: 'Pass', message: '', blockedUserAgents: [], responseCode: 200 },
  ttfbMs: 1200,
  aiDirectives: { noai: false, noimageai: false, noindex: false, raw: [] },
  htmlSizeAnalysis: { bytes: 50 * 1024, domElements: 800, status: 'Pass' },
  paywallDetection: { detected: false, signals: [], status: 'Pass' },
  altTextScore: 0,
  internalLinkScore: 0,
  jsVisibilityGapPercent: null,
  extractableContentPercent: null,
  rawScore: 0,
  gate: { triggered: false, level: null, cap: 100, reason: null },
  overallScore: 0,
  summary: '',
} as unknown as CrawlabilityReport;

const scoreWith = (percent: number | null) =>
  recalculateCrawlabilityWithExtractableContent(REPORT, percent).rawScore;

describe('recalculateCrawlabilityWithExtractableContent', () => {
  it('takes 10 points when AI extractors keep none of the main text', () => {
    expect(scoreWith(0)).toBeCloseTo(scoreWith(85) - 10, 5);
  });

  it('takes fewer points the more the extractor keeps', () => {
    expect(scoreWith(10)).toBeCloseTo(scoreWith(85) - 5, 5);
  });

  it('takes nothing when the extractor keeps enough', () => {
    expect(scoreWith(20)).toBeCloseTo(scoreWith(85), 5);
  });

  it('records the percent on the report', () => {
    expect(recalculateCrawlabilityWithExtractableContent(REPORT, 9).extractableContentPercent).toBe(
      9,
    );
  });
});
