import { describe, it, expect } from 'vitest';
import {
  calculateDetailedContentScore,
  calculateTotalAIReadinessScore,
  contentCategories,
  isHomepage,
} from '../../shared/scoring';

// Current weights in shared/scoring.ts:
//   Density: 0.33 | Factuality: 0.25 | Structure: 0.20 | Freshness: 0.09 | Originality: 0.13

function makeMinimalReport(overrides: any = {}) {
  return {
    url: 'https://example.com/article/test',
    deterministicData: {},
    aiPromptResults: {},
    contentAuthor: null,
    contentPublishedDate: null,
    contentLastUpdatedDate: null,
    ...overrides,
  };
}

function makeFullReport(overrides: any = {}) {
  return {
    url: 'https://example.com/blog/test-article',
    deterministicData: {
      density_signals: { entityScore: 7, fluffScore: 8 },
      factuality_signals: { body_external_link_density: 2.0 },
      structural_analysis: {
        heading_structure: { h1_count: 1, proper_hierarchy: true },
        semantic_elements: {
          article_count: 1,
          section_count: 2,
          figure_count: 1,
          figcaption_count: 0,
          aside_count: 0,
          details_count: 0,
        },
        link_analysis: { external_links: 5 },
      },
      structural_signals: {
        heading_hierarchy_violations: 0,
        duplicate_heading_count: 0,
        table_list_density: 8,
      },
      helpful_content_signals: { word_count: 1500, lists_count: 3, table_count: 1 },
      enhanced_schema_analysis: {
        detectedSchemas: [{ type: 'Article' }],
        likelyPageType: 'Article',
      },
      schema_analysis: { structured_data_present: true, schema_errors: [] },
      technical_trust_signals: {
        meta_description_length: 150,
        meta_description_present: true,
        og_completeness: {
          has_og_title: true,
          has_og_description: true,
          has_og_image: true,
          has_og_url: true,
          has_og_type: true,
          has_twitter_card: true,
        },
      },
      freshness_signals: { temporal_word_density: 1.5 },
      uniqueness_signals: { ttr: 0.55 },
      authoritativeness_signals: {
        author_bio_present: true,
        contact_info_present: true,
        social_media_links: 2,
      },
    },
    aiPromptResults: {
      vector_consensus: { score: 7.5 },
      stats: { llmVerification: { verifiedCount: 3, uniquenessScore: 7 } },
      tone_analysis: {
        result: JSON.stringify({
          audience_tone_analysis: { suitability_assessment: 'Good match' },
        }),
      },
    },
    contentAuthor: 'John Doe',
    contentPublishedDate: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString(),
    contentLastUpdatedDate: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString(),
    ...overrides,
  };
}

function makeHomepageReport(overrides: any = {}) {
  return makeFullReport({
    url: 'https://stripe.com/',
    deterministicData: {
      ...makeFullReport().deterministicData,
      enhanced_schema_analysis: {
        detectedSchemas: [{ type: 'Organization' }],
        likelyPageType: 'HomePage',
      },
    },
    contentAuthor: null,
    ...overrides,
  });
}

function makeProductReport(overrides: any = {}) {
  return makeFullReport({
    url: 'https://www.amazon.com/dp/B0D5H2ZPC2',
    deterministicData: {
      ...makeFullReport().deterministicData,
      enhanced_schema_analysis: {
        detectedSchemas: [{ type: 'Product' }],
        likelyPageType: 'Product',
      },
    },
    contentAuthor: null,
    ...overrides,
  });
}

function makeCrawlabilityReport(crawlOverrides: any = {}) {
  const defaultCrawl = {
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
      status: 'Pass',
      message: '',
      recommendation: null,
      isPresent: true,
      blocksLLMs: false,
      llmTxtUrl: '',
    },
    sitemapAnalysis: {
      status: 'Pass',
      message: '',
      recommendation: null,
      sitemapUrl: 'https://example.com/sitemap.xml',
      isAccessibleAndValid: true,
    },
    schemaAnalysis: { status: 'Pass', message: '', recommendation: null, detectedSchemas: [] },
    wafAnalysis: { status: 'Pass', message: '', blockedUserAgents: [], responseCode: 200 },
    ttfbMs: 200,
    aiDirectives: { noai: false, noimageai: false, noindex: false, raw: [] },
    htmlSizeAnalysis: { bytes: 50000, domElements: 500, status: 'Pass' },
    paywallDetection: { detected: false, signals: [], status: 'Pass' },
    altTextScore: 3,
    internalLinkScore: 2,
    rawScore: 0,
    gate: { triggered: false, level: null, cap: 100, reason: null },
    overallScore: 0,
    summary: '',
    ...crawlOverrides,
  };

  return makeFullReport({
    deterministicData: {
      ...makeFullReport().deterministicData,
      crawlability_analysis: defaultCrawl,
    },
  });
}

// ═══════════════════════════════════════════════════════════════════════════
// Category weights
// ═══════════════════════════════════════════════════════════════════════════

describe('contentCategories weights', () => {
  const weights = contentCategories.map((c) => ({ name: c.name, weight: c.weight }));

  it('Density weight = 33%', () => {
    expect(weights.find((w) => w.name === 'Density')?.weight).toBe(0.33);
  });

  it('Factuality weight = 25%', () => {
    expect(weights.find((w) => w.name === 'Factuality')?.weight).toBe(0.25);
  });

  it('Structure weight = 20%', () => {
    expect(weights.find((w) => w.name === 'Structure')?.weight).toBe(0.2);
  });

  it('Freshness weight = 9%', () => {
    expect(weights.find((w) => w.name === 'Freshness')?.weight).toBe(0.09);
  });

  it('Originality weight = 13%', () => {
    expect(weights.find((w) => w.name === 'Originality')?.weight).toBe(0.13);
  });

  it('category weights sum to 1.0', () => {
    const total = contentCategories.reduce((s, c) => s + c.weight, 0);
    expect(Math.abs(total - 1.0)).toBeLessThan(0.001);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Content scoring — calculateDetailedContentScore
// ═══════════════════════════════════════════════════════════════════════════

describe('calculateDetailedContentScore', () => {
  describe('empty report', () => {
    it('does not crash on a minimal report', () => {
      expect(() => calculateDetailedContentScore(makeMinimalReport())).not.toThrow();
    });

    it('returns an overall score in the 0..10 range', () => {
      const result = calculateDetailedContentScore(makeMinimalReport());
      expect(result.overall).toBeGreaterThanOrEqual(0);
      expect(result.overall).toBeLessThanOrEqual(10);
    });

    it('returns results for all category buckets', () => {
      const result = calculateDetailedContentScore(makeMinimalReport());
      expect(Object.keys(result.categories).length).toBeGreaterThan(0);
      for (const [name, cat] of Object.entries(result.categories)) {
        if (cat.score === -1) continue; // excluded
        expect(cat.score, `Category ${name} out of range`).toBeGreaterThanOrEqual(0);
        expect(cat.score, `Category ${name} out of range`).toBeLessThanOrEqual(10);
      }
    });
  });

  describe('full article report', () => {
    const result = calculateDetailedContentScore(makeFullReport());

    it('activates Density category', () => {
      expect(result.categories['Density']?.score).toBeGreaterThan(0);
    });
    it('activates Factuality category', () => {
      expect(result.categories['Factuality']?.score).toBeGreaterThan(0);
    });
    it('activates Structure category', () => {
      expect(result.categories['Structure']?.score).toBeGreaterThan(0);
    });
    it('activates Freshness category', () => {
      expect(result.categories['Freshness']?.score).toBeGreaterThan(0);
    });
    it('activates Originality category', () => {
      expect(result.categories['Originality']?.score).toBeGreaterThan(0);
    });

    it('preserves base Density weight (0.33) for articles', () => {
      expect(Math.abs(result.categories['Density'].weight - 0.33)).toBeLessThan(0.001);
    });
    it('preserves base Freshness weight (0.09) for articles', () => {
      expect(Math.abs(result.categories['Freshness'].weight - 0.09)).toBeLessThan(0.001);
    });

    it('produces a reasonable overall score', () => {
      expect(result.overall).toBeGreaterThanOrEqual(4);
      expect(result.overall).toBeLessThanOrEqual(10);
    });

    it('applies a positive author modifier when author info is present', () => {
      expect(result.modifiers.author).toBeGreaterThan(0);
    });
  });

  describe('homepage — Freshness exclusion + weight redistribution', () => {
    const result = calculateDetailedContentScore(makeHomepageReport());

    it('excludes Freshness for homepages', () => {
      expect(result.categories['Freshness']?.score).toBe(-1);
    });
    it('zeros Freshness weight for homepages', () => {
      expect(result.categories['Freshness']?.weight).toBe(0);
    });
    it('flags isHomepageOptimized', () => {
      expect(result.isHomepageOptimized).toBe(true);
    });
    it('redistributes active weights to sum ~1.0', () => {
      const activeWeightSum = Object.values(result.categories)
        .filter((c) => c.score !== -1)
        .reduce((s, c) => s + c.weight, 0);
      expect(Math.abs(activeWeightSum - 1.0)).toBeLessThan(0.01);
    });
    it('bumps Density weight after redistribution (>0.35)', () => {
      expect(result.categories['Density'].weight).toBeGreaterThan(0.35);
    });
  });

  describe('product page — Freshness exclusion + no author modifier', () => {
    const result = calculateDetailedContentScore(makeProductReport());

    it('excludes Freshness for product pages', () => {
      expect(result.categories['Freshness']?.score).toBe(-1);
    });
    it('applies no author modifier for product pages', () => {
      expect(result.modifiers.author).toBe(0);
    });
  });

  describe('Density metrics', () => {
    it('high entity-ratio scores higher than low entity-ratio', () => {
      const high = calculateDetailedContentScore(
        makeMinimalReport({
          deterministicData: { density_signals: { entityScore: 9, fluffScore: 9 } },
        }),
      );
      const low = calculateDetailedContentScore(
        makeMinimalReport({
          deterministicData: { density_signals: { entityScore: 2, fluffScore: 2 } },
        }),
      );
      expect(high.categories['Density']?.score ?? 0).toBeGreaterThan(
        low.categories['Density']?.score ?? 0,
      );
    });
  });

  describe('Originality metrics', () => {
    it('varied wording scores higher than recycled wording', () => {
      const high = calculateDetailedContentScore(
        makeMinimalReport({
          deterministicData: {
            uniqueness_signals: {
              mattr: 0.78,
              ttr: 0.45,
              uniqueTokens: 900,
              totalTokens: 2000,
            },
          },
        }),
      );
      const low = calculateDetailedContentScore(
        makeMinimalReport({
          deterministicData: {
            uniqueness_signals: {
              mattr: 0.5,
              ttr: 0.28,
              uniqueTokens: 560,
              totalTokens: 2000,
            },
          },
        }),
      );
      expect(high.categories['Originality']?.score ?? 0).toBeGreaterThan(
        low.categories['Originality']?.score ?? 0,
      );
    });
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// isHomepage
// ═══════════════════════════════════════════════════════════════════════════

describe('isHomepage', () => {
  it.each([
    ['https://stripe.com/', true],
    ['https://stripe.com', true],
    ['https://example.com/index.html', true],
    ['https://example.com/home', true],
    ['https://example.com/en', true],
    ['https://example.com/blog/article', false],
    ['https://example.com/products/123', false],
  ])('%s → %s', (url, expected) => {
    expect(isHomepage(url)).toBe(expected);
  });

  // The short-path rule exists for locale roots. It used to accept any
  // one-segment path of three characters or fewer, which quietly swept in
  // ordinary sections — and a page treated as the homepage has the Factuality
  // and Freshness categories excluded from its content score entirely.
  it.each([
    ['https://example.com/de', true],
    ['https://example.com/fr', true],
    ['https://example.com/ja', true],
    ['https://example.com/pt-br', true],
    ['https://example.com/en-US', true],
    ['https://example.com/zh-Hans', true],
    ['https://example.com/en/', true],
  ])('treats the locale root %s as a homepage', (url, expected) => {
    expect(isHomepage(url)).toBe(expected);
  });

  it.each([
    ['https://example.com/faq', false],
    ['https://example.com/api', false],
    ['https://example.com/seo', false],
    ['https://example.com/dev', false],
    ['https://example.com/ai', false],
    ['https://example.com/ui', false],
    ['https://example.com/vr', false],
    ['https://example.com/app', false],
    ['https://example.com/pricing', false],
  ])('does not treat the section %s as a homepage', (url, expected) => {
    expect(isHomepage(url)).toBe(expected);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Total score — calculateTotalAIReadinessScore
// ═══════════════════════════════════════════════════════════════════════════

describe('calculateTotalAIReadinessScore', () => {
  it('returns a high score when all crawlability checks pass', () => {
    const report = makeCrawlabilityReport();
    report.deterministicData.crawlability_analysis.overallScore = 100;
    const total = calculateTotalAIReadinessScore(report);
    expect(total).toBeGreaterThanOrEqual(50);
    expect(total).toBeLessThanOrEqual(100);
  });

  it('returns a low score when WAF blocks AI bots (gate-capped)', () => {
    const report = makeCrawlabilityReport({
      wafAnalysis: {
        status: 'Fail',
        message: 'Blocked',
        blockedUserAgents: ['GPTBot', 'PerplexityBot', 'ClaudeBot'],
        responseCode: 403,
      },
    });
    report.deterministicData.crawlability_analysis.overallScore = 10;
    report.deterministicData.crawlability_analysis.gate = {
      triggered: true,
      level: 'fatal',
      cap: 10,
      reason: 'WAF blocks AI bots',
    };
    const total = calculateTotalAIReadinessScore(report);
    expect(total).toBeGreaterThanOrEqual(0);
    expect(total).toBeLessThanOrEqual(55);
  });

  it('caps total when HTTPS is missing (severe gate)', () => {
    const report = makeCrawlabilityReport({
      httpsAnalysis: { status: 'Fail', message: 'No HTTPS', recommendation: null },
    });
    report.deterministicData.crawlability_analysis.overallScore = 30;
    report.deterministicData.crawlability_analysis.gate = {
      triggered: true,
      level: 'severe',
      cap: 30,
      reason: 'HTTPS missing',
    };
    const total = calculateTotalAIReadinessScore(report);
    expect(total).toBeGreaterThanOrEqual(0);
    expect(total).toBeLessThanOrEqual(65);
  });

  it('follows the total formula: content * 10 * 0.5 + crawl * 0.5', () => {
    const report = makeCrawlabilityReport();
    report.deterministicData.crawlability_analysis.overallScore = 80;
    const contentResult = calculateDetailedContentScore(report);
    const expected = Math.round(contentResult.overall * 10 * 0.5 + 80 * 0.5);
    const actual = calculateTotalAIReadinessScore(report);
    expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Edge cases — defensive against missing/malformed signals
// ═══════════════════════════════════════════════════════════════════════════

describe('edge cases', () => {
  it('does not crash without density_signals', () => {
    const result = calculateDetailedContentScore(makeMinimalReport({ deterministicData: {} }));
    expect(result.overall).toBeGreaterThanOrEqual(0);
    expect(result.overall).toBeLessThanOrEqual(10);
  });

  it('does not crash without vector_consensus', () => {
    expect(() =>
      calculateDetailedContentScore(makeMinimalReport({ aiPromptResults: {} })),
    ).not.toThrow();
  });

  it('does not crash without factuality_signals', () => {
    expect(() =>
      calculateDetailedContentScore(
        makeMinimalReport({
          deterministicData: { density_signals: { entityScore: 5, fluffScore: 5 } },
        }),
      ),
    ).not.toThrow();
  });

  it('does not crash without heading structure', () => {
    expect(() =>
      calculateDetailedContentScore(
        makeMinimalReport({ deterministicData: { structural_analysis: {} } }),
      ),
    ).not.toThrow();
  });

  it('does not crash without freshness_signals', () => {
    expect(() =>
      calculateDetailedContentScore(
        makeMinimalReport({ deterministicData: { freshness_signals: {} } }),
      ),
    ).not.toThrow();
  });

  it('does not crash without uniqueness_signals', () => {
    expect(() =>
      calculateDetailedContentScore(
        makeMinimalReport({ deterministicData: { uniqueness_signals: {} } }),
      ),
    ).not.toThrow();
  });

  it('does not crash with an empty URL', () => {
    expect(() => calculateDetailedContentScore(makeMinimalReport({ url: '' }))).not.toThrow();
  });

  it('does not crash without crawlability_analysis', () => {
    const total = calculateTotalAIReadinessScore(makeMinimalReport({ deterministicData: {} }));
    expect(total).toBeGreaterThanOrEqual(0);
    expect(total).toBeLessThanOrEqual(100);
  });
});

describe('agent readiness bonus in calculateTotalAIReadinessScore', () => {
  it('report without agent_readiness_analysis scores exactly as before (backward compat)', () => {
    const report = makeFullReport({
      deterministicData: {
        ...makeFullReport().deterministicData,
        crawlability_analysis: { overallScore: 80 },
      },
    });
    const withoutKey = calculateTotalAIReadinessScore(report);
    // sanity: same report, explicitly zero bonus
    (report.deterministicData as any).agent_readiness_analysis = { bonusPoints: 0 };
    expect(calculateTotalAIReadinessScore(report)).toBe(withoutKey);
  });

  it('adds bonusPoints to the total', () => {
    const report = makeFullReport({
      deterministicData: {
        ...makeFullReport().deterministicData,
        crawlability_analysis: { overallScore: 80 },
      },
    });
    const base = calculateTotalAIReadinessScore(report);
    (report.deterministicData as any).agent_readiness_analysis = { bonusPoints: 3 };
    expect(calculateTotalAIReadinessScore(report)).toBe(Math.min(100, base + 3));
  });

  it('caps the total at 100', () => {
    const report = makeFullReport({
      deterministicData: {
        ...makeFullReport().deterministicData,
        crawlability_analysis: { overallScore: 100 },
        agent_readiness_analysis: { bonusPoints: 4 },
      },
    });
    expect(calculateTotalAIReadinessScore(report)).toBeLessThanOrEqual(100);
  });

  it('never lets malformed bonus values subtract or exceed +4', () => {
    const report = makeFullReport({
      deterministicData: {
        ...makeFullReport().deterministicData,
        crawlability_analysis: { overallScore: 80 },
      },
    });
    const base = calculateTotalAIReadinessScore(report);
    (report.deterministicData as any).agent_readiness_analysis = { bonusPoints: -5 };
    expect(calculateTotalAIReadinessScore(report)).toBe(base);
    (report.deterministicData as any).agent_readiness_analysis = { bonusPoints: 99 };
    expect(calculateTotalAIReadinessScore(report)).toBe(Math.min(100, base + 4));
  });
});
