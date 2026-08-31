/**
 * Characterization tests for the fix-checklist duplication.
 *
 * There are TWO independent implementations of "generate the customer-facing
 * fix checklist" today:
 *   - server/services/fixChecklistService.ts  -> generateFixChecklist()
 *   - client/src/components/fix-checklist.tsx -> generateContentItems() + generateCrawlabilityItems()
 *
 * This file pins down what EACH ONE PRODUCES RIGHT NOW, bugs included, before
 * any consolidation happens. It snapshots full output (severity, category,
 * metric, problem, fix, ordering) for four fixtures spanning: a healthy page,
 * a page failing content checks, a page failing crawlability checks, and a
 * page with missing/partial data.
 *
 * Do not "fix" a snapshot here without a corresponding line in
 * docs/superpowers/reports/checklist-consolidation-report.md explaining what
 * changed and why. Snapshots that
 * change without explanation are exactly the silent-drift risk this file
 * exists to catch.
 *
 * POST-CONSOLIDATION UPDATE (see
 * docs/superpowers/reports/checklist-consolidation-report.md for the
 * full divergence inventory and decisions): both implementations now call
 * into shared/fixChecklist.ts, so "server output" and "client output" are
 * expected to be identical from here on for every fixture. Three snapshots
 * changed when the consolidation landed, all deliberate:
 *   1. content-failing > server output: gained a "Quick Win" and a dynamic
 *      "Missing FAQ Schema" item. The server was silently discarding
 *      deterministicData.content_insights.pageSummary, a real signal the
 *      client-only implementation already surfaced. Decision: adopt the
 *      client's behavior (feature the server was missing, not client
 *      cruft).
 *   2. content-failing > client output: wording changed on nearly every
 *      item (Facts & Details, Filler Words, Links to Sources, AI Text,
 *      Topic Focus, Tables and Lists, Schema Markup, Freshness, Heading
 *      Structure, Content Repetition, Author Info) to the server's more
 *      specific, evidence-backed copy. Decision: server wins (it has the
 *      downstream consumers - domain aggregator + public API).
 *   3. crawlability-failing > client output: the "Image Descriptions" item
 *      (previously shown for altTextScore=2, i.e. 75% alt-text coverage)
 *      no longer appears, and "Paywall" wording lost its client-only
 *      hyphen in favor of the server's period. Decision: bug fix -
 *      altTextScore is a 0-3 scale, so the client's `< 7`/`< 8` gate
 *      (written as if the scale were 0-10) was firing far more often than
 *      the server's correct `< 2` gate intended.
 */
import { describe, it, expect } from 'vitest';
import { generateFixChecklist } from '../services/fixChecklistService';
import {
  generateContentItems as clientGenerateContentItems,
  generateCrawlabilityItems as clientGenerateCrawlabilityItems,
  SEVERITY_ORDER,
} from '@/components/fix-checklist';

// ── Fixture builders ────────────────────────────────────────────────────────

function daysAgoIso(days: number): string {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
}

/** A ContentScoreResult with every content-checklist breakdown key present. */
function buildContentScore(breakdown: Record<string, number>, overall: number): any {
  return {
    overall,
    categories: {},
    isHomepageOptimized: false,
    modifiers: { author: 0, tone: 0, aiText: 0 },
    breakdown,
  };
}

function sortBySeverity(items: any[]): any[] {
  return [...items].sort(
    (a, b) => (SEVERITY_ORDER[a.severity] ?? 99) - (SEVERITY_ORDER[b.severity] ?? 99),
  );
}

/** Runs the client's two generation functions and combines+sorts them the
 * same way FixChecklist / PrintFixChecklistPage do, so the result is
 * directly comparable to the server's generateFixChecklist(..., 'full'). */
function runClient(report: any, contentScoreData: any, crawlabilityReport: any): any[] {
  const content = clientGenerateContentItems(report, contentScoreData);
  const crawl = clientGenerateCrawlabilityItems(report, crawlabilityReport);
  return sortBySeverity([...content, ...crawl]);
}

function runServer(report: any, contentScoreData: any, crawlabilityReport: any): any[] {
  return generateFixChecklist(report, contentScoreData, crawlabilityReport, 'full');
}

// ── Fixture A: healthy page ─────────────────────────────────────────────────
// Everything scores well; both implementations should produce an empty (or
// near-empty) checklist.

const healthyBreakdown = {
  'Entity-to-Token Ratio': 9,
  'Filler Words': 9,
  'Outbound Citation Density': 9,
  'Semantic Cohesion': 9,
  'DOM Heading Cleanliness': 9,
  'Table/List Density': 9,
  'JSON-LD Schema': 9,
  'Metadata Freshness': 9,
  'Content Repetition': 9,
  'AI Text': 9,
};

const healthyReport: any = {
  url: 'https://healthy.example.com/guide',
  contentAuthor: 'Jane Doe',
  contentPublishedDate: daysAgoIso(10),
  contentLastUpdatedDate: daysAgoIso(2),
  deterministicData: {
    helpful_content_signals: { word_count: 2000, lists_count: 4, table_count: 1 },
    entity_analysis: { entity_count: 60, total_entities: 60 },
    density_signals: { entityRatio: 3.0, fluffPercentage: 2, fluffWords: [] },
    structural_analysis: {
      link_analysis: { external_links: 6, internal_links: 15 },
      heading_structure: { h1_count: 1, h2_count: 5, proper_hierarchy: true },
      multimedia_analysis: { alt_text_coverage: 100, image_count: 8 },
    },
    structural_signals: {
      heading_details: [],
      duplicate_headings: [],
      heading_hierarchy_violations: 0,
    },
    enhanced_schema_analysis: {
      likelyPageType: 'Article',
      detectedSchemas: [{ type: 'Article' }],
      richResultEligibility: { missingForEligibility: [] },
    },
    schema_analysis: { detected_types: ['Article'] },
    sentence_redundancy: { redundantPct: 2 },
    uniqueness_signals: { totalTokens: 2000, uniqueTokens: 1900 },
    ai_text_signals: { topTellPhrases: [], topTellWords: [] },
    jsVisibilityGap: { missingPercent: 0 },
  },
};

const healthyContentScore = buildContentScore(healthyBreakdown, 9);

const healthyCrawl: any = {
  gate: { triggered: false, level: null, reason: null },
  wafAnalysis: { status: 'Pass', blockedUserAgents: [] },
  robotsAnalysis: { status: 'Pass', blockedGenerativeAgents: [] },
  httpsAnalysis: { status: 'Pass' },
  ttfbMs: 180,
  sitemapAnalysis: { status: 'Pass', isAccessibleAndValid: true },
  htmlSizeAnalysis: { status: 'Pass', bytes: 40000, domElements: 900 },
  aiDirectives: { noai: false, noimageai: false, noindex: false },
  paywallDetection: { detected: false },
  internalLinkScore: 2,
  altTextScore: 3,
};

// ── Fixture B: content-failing page ─────────────────────────────────────────
// Every content metric is weak. Also exercises the client-only
// Quick Wins / Top Issues block and its dedup logic.

const failingBreakdown = {
  'Entity-to-Token Ratio': 2,
  'Filler Words': 3,
  'Outbound Citation Density': 1,
  'Semantic Cohesion': 4,
  'DOM Heading Cleanliness': 5,
  'Table/List Density': 2,
  'JSON-LD Schema': 3,
  'Metadata Freshness': 2,
  'Content Repetition': 6,
  'AI Text': 3,
};

const contentFailingReport: any = {
  url: 'https://weak.example.com/product/widgets',
  contentAuthor: undefined,
  contentPublishedDate: daysAgoIso(400),
  contentLastUpdatedDate: undefined,
  deterministicData: {
    helpful_content_signals: { word_count: 1200, lists_count: 0, table_count: 0 },
    entity_analysis: { entity_count: 8, total_entities: 8 },
    density_signals: {
      entityRatio: 0.7,
      fluffPercentage: 22,
      fluffWords: [
        { word: 'very', count: 9 },
        { word: 'really', count: 5 },
        { word: 'just', count: 4 },
        { word: 'actually', count: 3 },
        { word: 'basically', count: 2 },
      ],
    },
    factuality_signals: { body_external_links: 0 },
    structural_analysis: {
      link_analysis: { external_links: 0, internal_links: 6 },
      heading_structure: { h1_count: 2, h2_count: 2, proper_hierarchy: false },
      multimedia_analysis: { alt_text_coverage: 100, image_count: 4 },
    },
    structural_signals: {
      heading_details: [
        { level: 1, text: 'Best Widgets Guide' },
        { level: 1, text: 'Widgets For Everyone' },
        { level: 2, text: 'History' },
        { level: 2, text: 'Pricing' },
        { level: 4, text: 'Deep Dive', issue: 'hierarchy_skip' },
      ],
      duplicate_headings: ['Pricing'],
      heading_hierarchy_violations: 1,
    },
    enhanced_schema_analysis: {
      likelyPageType: 'Product',
      detectedSchemas: [{ type: 'WebPage' }],
      richResultEligibility: { missingForEligibility: ['review', 'price'] },
    },
    schema_analysis: { detected_types: ['WebPage'] },
    sentence_redundancy: { redundantPct: 35 },
    uniqueness_signals: { totalTokens: 1000, uniqueTokens: 550 },
    ai_text_signals: {
      topTellPhrases: ['delve into', 'it is important to note', "in today's digital landscape"],
      topTellWords: [
        { word: 'leverage', count: 6 },
        { word: 'utilize', count: 4 },
      ],
    },
    content_insights: {
      pageSummary: {
        quickWins: ['Add a comparison table for pricing tiers.', 'Shorten the intro paragraph.'],
        topIssues: [
          {
            type: 'Missing FAQ Schema',
            count: 1,
            description: 'No FAQ schema found despite FAQ-style content.',
            impact: 'medium',
          },
          {
            // Same metric name as an item already generated above ->
            // client's coveredMetrics dedup should drop this one.
            type: 'Facts & Details',
            description: 'Entity density is low across the page.',
            impact: 'high',
          },
        ],
      },
    },
    jsVisibilityGap: { missingPercent: 0 },
  },
};

const contentFailingScore = buildContentScore(failingBreakdown, 3);

// Crawlability is clean for this fixture - it isolates content-side drift.
const cleanCrawl: any = {
  gate: { triggered: false, level: null, reason: null },
  wafAnalysis: { status: 'Pass', blockedUserAgents: [] },
  robotsAnalysis: { status: 'Pass', blockedGenerativeAgents: [] },
  httpsAnalysis: { status: 'Pass' },
  ttfbMs: 150,
  sitemapAnalysis: { status: 'Pass', isAccessibleAndValid: true },
  htmlSizeAnalysis: { status: 'Pass', bytes: 50000, domElements: 1000 },
  aiDirectives: { noai: false, noimageai: false, noindex: false },
  paywallDetection: { detected: false },
  internalLinkScore: 2,
  altTextScore: 3,
};

// ── Fixture C: crawlability-failing page ────────────────────────────────────
// Content is clean; crawlability fails almost everything. altTextScore is
// deliberately set to 2 (of a 0-3 scale, 75% coverage) - just high enough
// that the server's `< 2` gate does NOT fire, but low enough that the
// client's `< 7` gate (written as if the scale were 0-10) fires anyway.

const crawlabilityFailingReport: any = {
  url: 'https://broken.example.com/',
  contentAuthor: 'Jane Doe',
  contentPublishedDate: daysAgoIso(5),
  contentLastUpdatedDate: daysAgoIso(1),
  deterministicData: {
    helpful_content_signals: { word_count: 1800, lists_count: 3, table_count: 1 },
    entity_analysis: { entity_count: 50, total_entities: 50 },
    density_signals: { entityRatio: 2.8, fluffPercentage: 3, fluffWords: [] },
    structural_analysis: {
      link_analysis: { external_links: 5, internal_links: 1 },
      heading_structure: { h1_count: 1, h2_count: 4, proper_hierarchy: true },
      multimedia_analysis: { alt_text_coverage: 75, image_count: 12 },
    },
    structural_signals: {
      heading_details: [],
      duplicate_headings: [],
      heading_hierarchy_violations: 0,
    },
    enhanced_schema_analysis: {
      likelyPageType: 'Article',
      detectedSchemas: [{ type: 'Article' }],
      richResultEligibility: { missingForEligibility: [] },
    },
    schema_analysis: { detected_types: ['Article'] },
    sentence_redundancy: { redundantPct: 2 },
    uniqueness_signals: { totalTokens: 1800, uniqueTokens: 1700 },
    ai_text_signals: { topTellPhrases: [], topTellWords: [] },
    jsVisibilityGap: { missingPercent: 65, detectedFramework: 'React', pageType: 'BlogPosting' },
    detectedFramework: 'React',
  },
};

const crawlabilityFailingScore = buildContentScore(healthyBreakdown, 9);

const failingCrawl: any = {
  gate: { triggered: true, level: 'block', reason: 'WAF firewall blocking crawlers' },
  wafAnalysis: { status: 'Fail', blockedUserAgents: ['GPTBot', 'ClaudeBot'] },
  robotsAnalysis: { status: 'Fail', blockedGenerativeAgents: ['PerplexityBot'] },
  httpsAnalysis: { status: 'Fail', message: 'No SSL certificate detected.' },
  ttfbMs: 2500,
  sitemapAnalysis: { status: 'Fail', isAccessibleAndValid: false },
  htmlSizeAnalysis: { status: 'Fail', bytes: 350000, domElements: 4200 },
  aiDirectives: { noai: true, noimageai: false, noindex: true },
  paywallDetection: { detected: true },
  internalLinkScore: 0,
  altTextScore: 2,
};

// ── Fixture D: missing / partial data ───────────────────────────────────────
// Sparse deterministicData, empty breakdown, null crawlability report.
// Both implementations should degrade gracefully (no throw, no items where
// there is no signal to report).

const partialReport: any = {
  url: 'https://sparse.example.com/',
  contentAuthor: undefined,
  deterministicData: {},
};

const partialContentScore = buildContentScore({}, undefined as unknown as number);

// ── Tests ────────────────────────────────────────────────────────────────

describe('fix checklist drift characterization (pre-consolidation)', () => {
  describe('fixture: healthy page', () => {
    it('server output', () => {
      expect(runServer(healthyReport, healthyContentScore, healthyCrawl)).toMatchSnapshot();
    });
    it('client output', () => {
      expect(runClient(healthyReport, healthyContentScore, healthyCrawl)).toMatchSnapshot();
    });
  });

  describe('fixture: content-failing page', () => {
    it('server output', () => {
      expect(runServer(contentFailingReport, contentFailingScore, cleanCrawl)).toMatchSnapshot();
    });
    it('client output', () => {
      expect(runClient(contentFailingReport, contentFailingScore, cleanCrawl)).toMatchSnapshot();
    });
  });

  describe('fixture: crawlability-failing page', () => {
    it('server output', () => {
      expect(
        runServer(crawlabilityFailingReport, crawlabilityFailingScore, failingCrawl),
      ).toMatchSnapshot();
    });
    it('client output', () => {
      expect(
        runClient(crawlabilityFailingReport, crawlabilityFailingScore, failingCrawl),
      ).toMatchSnapshot();
    });
  });

  describe('fixture: missing/partial data', () => {
    it('server output', () => {
      expect(runServer(partialReport, partialContentScore, null)).toMatchSnapshot();
    });
    it('client output', () => {
      expect(runClient(partialReport, partialContentScore, null)).toMatchSnapshot();
    });
  });
});
