/**
 * /how-the-score-works shows points and limits. These tests run the scoring
 * code, so a changed rule fails here until the page says the same.
 */
import { describe, expect, it } from 'vitest';
import {
  CRAWLABILITY_CAPS,
  CRAWLABILITY_CHECKS,
  HALF,
  MAX_AGENT_BONUS,
  MAX_AUTHOR_BONUS,
  MAX_DEDUCTIONS,
  MAX_STOCK_PHRASE_LOSS,
  MAX_TONE_CHANGE,
} from '@shared/scoreFacts';
import {
  calculateDetailedContentScore,
  calculateToneAudienceAlignment,
  calculateTotalAIReadinessScore,
} from '@shared/scoring';
import { getMetric } from '../config/metricRegistry';
import {
  recalculateCrawlabilityWithJsGap,
  type CrawlabilityReport,
} from '../services/crawlabilityAnalysis';

const PERFECT = {
  httpsAnalysis: { status: 'Pass' },
  robotsAnalysis: { status: 'Pass', blockedGenerativeAgents: [] },
  llmTxtAnalysis: { isPresent: true, conformance: 'exemplary' },
  sitemapAnalysis: { status: 'Pass' },
  wafAnalysis: { status: 'Pass' },
  ttfbMs: 100,
  aiDirectives: { noai: false, noimageai: false, noindex: false },
  htmlSizeAnalysis: { bytes: 10_000 },
  paywallDetection: { detected: false, status: 'Pass' },
  altTextScore: 3,
  internalLinkScore: 2,
  extractableContentPercent: 100,
};

/** The score of a page without a problem, except for the given ones. */
function score(problems: object = {}, jsGap = 0) {
  const report = { ...PERFECT, ...problems, jsVisibilityGapPercent: null };
  return recalculateCrawlabilityWithJsGap(report as unknown as CrawlabilityReport, jsGap);
}

const WORST: Record<string, object> = {
  https: { httpsAnalysis: { status: 'Fail' } },
  robots_txt: { robotsAnalysis: { status: 'Fail', blockedGenerativeAgents: ['OAI-SearchBot'] } },
  waf_detection: { wafAnalysis: { status: 'Fail' } },
  ttfb: { ttfbMs: 9000 },
  xml_sitemap: { sitemapAnalysis: { status: 'Fail', sitemapUrl: null } },
  ai_meta_directives: { aiDirectives: { noai: false, noimageai: false, noindex: true } },
  html_size: { htmlSizeAnalysis: { bytes: 50_000_000 } },
  paywall: { paywallDetection: { detected: true, status: 'Fail' } },
  llm_txt: { llmTxtAnalysis: { isPresent: false } },
  alt_text: { altTextScore: 0 },
  internal_links: { internalLinkScore: 0 },
};

describe('the crawlability numbers of the page', () => {
  it('add up to 100 points', () => {
    expect(CRAWLABILITY_CHECKS.reduce((sum, check) => sum + check.points, 0)).toBe(100);
    expect(score().overallScore).toBe(100);
  });

  it.each(CRAWLABILITY_CHECKS.map((check) => [check.key, check.points, check.label] as const))(
    '%s is worth %i points and has the name of the report',
    (key, points, label) => {
      expect(100 - score(WORST[key]).rawScore).toBeCloseTo(points);
      expect(getMetric(key)).toMatchObject({ maxPoints: points, displayName: label });
    },
  );

  it('names the most points that JavaScript and the extractor take', () => {
    expect(100 - score({}, 100).rawScore).toBe(MAX_DEDUCTIONS.javascript);
    expect(100 - score({ extractableContentPercent: 0 }).rawScore).toBe(MAX_DEDUCTIONS.extractor);
  });

  it('names every limit', () => {
    const some = { status: 'Warn', blockedGenerativeAgents: ['OAI-SearchBot'] };
    const limits = [
      score(WORST.robots_txt),
      score({ botRefusal: { status: 403 } }),
      score({}, 90),
      score(WORST.https),
      score(WORST.paywall),
      score(WORST.ai_meta_directives),
      score({}, 50),
      score({ robotsAnalysis: some }),
      score({}, 30),
    ].map((report) => report.gate.cap);
    expect(limits).toEqual([10, 10, 15, 30, 30, 30, 35, 50, 55]);
    expect(CRAWLABILITY_CAPS.map(({ cap }) => cap)).toEqual([...new Set(limits)]);
    expect(score({}, 29).gate.triggered).toBe(false);
    const noai = score({ aiDirectives: { noai: true, noimageai: false, noindex: false } });
    expect(noai.gate.triggered).toBe(false);
    expect(noai.overallScore).toBe(96);
  });
});

describe('the other numbers of the page', () => {
  const page = (deterministicData: object, more: object = {}) => ({
    url: 'https://example.com/blog/post',
    deterministicData,
    ...more,
  });

  it('counts both parts as one half', () => {
    const base = calculateTotalAIReadinessScore(
      page({ crawlability_analysis: { overallScore: 0 } }),
    );
    const full = calculateTotalAIReadinessScore(
      page({ crawlability_analysis: { overallScore: 100 } }),
    );
    expect(full - base).toBe(HALF);
  });

  it('gives at most the bonus for agent standards', () => {
    const total = (bonusPoints: number) =>
      calculateTotalAIReadinessScore(page({ agent_readiness_analysis: { bonusPoints } }));
    expect(total(1) - total(0)).toBe(1);
    expect(total(8) - total(0)).toBe(MAX_AGENT_BONUS);
  });

  it('gives at most the bonus for an author', () => {
    const { modifiers } = calculateDetailedContentScore(
      page(
        {
          authoritativeness_signals: {
            author_bio_present: true,
            contact_info_present: true,
            social_media_links: 3,
          },
        },
        { contentAuthor: 'A name' },
      ),
    );
    expect(modifiers.author * 10).toBeCloseTo(MAX_AUTHOR_BONUS);
  });

  it('names the change by tone and by stock phrases', () => {
    const tone = (suitability_assessment: string) =>
      calculateToneAudienceAlignment({
        aiPromptResults: { tone_analysis: { result: { suitability_assessment } } },
      });
    expect((tone('excellent') - 1) * 100).toBeCloseTo(MAX_TONE_CHANGE);
    expect((1 - tone('poor')) * 100).toBeCloseTo(MAX_TONE_CHANGE);
    expect(MAX_STOCK_PHRASE_LOSS).toBe(45);
  });
});
