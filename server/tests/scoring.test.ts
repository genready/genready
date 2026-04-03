/**
 * Scoring System Tests
 * Run with: npx tsx server/tests/scoring.test.ts
 */
import {
  calculateDetailedContentScore,
  calculateTotalAIReadinessScore,
  contentCategories,
  isHomepage,
  ContentScoreResult,
} from '../../shared/scoring';

let passed = 0;
let failed = 0;
const failures: string[] = [];

function assert(condition: boolean, name: string, details?: string) {
  if (condition) {
    passed++;
    console.log(`  ✅ ${name}`);
  } else {
    failed++;
    const msg = `  ❌ ${name}${details ? ` — ${details}` : ''}`;
    console.log(msg);
    failures.push(msg);
  }
}

function assertApprox(actual: number, expected: number, tolerance: number, name: string) {
  assert(
    Math.abs(actual - expected) <= tolerance,
    name,
    `expected ~${expected}, got ${actual}`
  );
}

function assertRange(actual: number, min: number, max: number, name: string) {
  assert(
    actual >= min && actual <= max,
    name,
    `expected ${min}-${max}, got ${actual}`
  );
}

// ── Helpers ──────────────────────────────────────────────────────────────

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
        semantic_elements: { article_count: 1, section_count: 2, figure_count: 1, figcaption_count: 0, aside_count: 0, details_count: 0 },
        link_analysis: { external_links: 5 },
      },
      structural_signals: { heading_hierarchy_violations: 0, duplicate_heading_count: 0, table_list_density: 8 },
      helpful_content_signals: { word_count: 1500, lists_count: 3, table_count: 1 },
      enhanced_schema_analysis: { detectedSchemas: [{ type: 'Article' }], likelyPageType: 'Article' },
      schema_analysis: { structured_data_present: true, schema_errors: [] },
      technical_trust_signals: {
        meta_description_length: 150,
        meta_description_present: true,
        og_completeness: { has_og_title: true, has_og_description: true, has_og_image: true, has_og_url: true, has_og_type: true, has_twitter_card: true },
      },
      freshness_signals: { temporal_word_density: 1.5 },
      uniqueness_signals: { ttr: 0.55 },
      authoritativeness_signals: { author_bio_present: true, contact_info_present: true, social_media_links: 2 },
    },
    aiPromptResults: {
      vector_consensus: { score: 7.5 },
      stats: { llmVerification: { verifiedCount: 3, uniquenessScore: 7 } },
      tone_analysis: { result: JSON.stringify({ audience_tone_analysis: { suitability_assessment: 'Good match' } }) },
    },
    contentAuthor: 'John Doe',
    contentPublishedDate: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString(), // 30 days ago
    contentLastUpdatedDate: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString(), // 5 days ago
    ...overrides,
  };
}

function makeHomepageReport(overrides: any = {}) {
  return makeFullReport({
    url: 'https://stripe.com/',
    deterministicData: {
      ...makeFullReport().deterministicData,
      enhanced_schema_analysis: { detectedSchemas: [{ type: 'Organization' }], likelyPageType: 'HomePage' },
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
      enhanced_schema_analysis: { detectedSchemas: [{ type: 'Product' }], likelyPageType: 'Product' },
    },
    contentAuthor: null,
    ...overrides,
  });
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST SUITE: Content Scoring
// ═══════════════════════════════════════════════════════════════════════════

console.log('\n══ Content Scoring Tests ══');

// --- Category weights ---
console.log('\n── Category Weights ──');
{
  const weights = contentCategories.map(c => ({ name: c.name, weight: c.weight }));
  assert(weights.find(w => w.name === 'Density')?.weight === 0.32, 'Density weight = 32%');
  assert(weights.find(w => w.name === 'Factuality')?.weight === 0.25, 'Factuality weight = 25%');
  assert(weights.find(w => w.name === 'Structure')?.weight === 0.20, 'Structure weight = 20%');
  assert(weights.find(w => w.name === 'Freshness')?.weight === 0.13, 'Freshness weight = 13%');
  assert(weights.find(w => w.name === 'Uniqueness')?.weight === 0.10, 'Uniqueness weight = 10%');

  const total = contentCategories.reduce((s, c) => s + c.weight, 0);
  assertApprox(total, 1.0, 0.001, 'Category weights sum to 1.0');
}

// --- Empty report (no crashes, neutral scores) ---
console.log('\n── Empty Report ──');
{
  const report = makeMinimalReport();
  let result: ContentScoreResult;
  try {
    result = calculateDetailedContentScore(report);
    assert(true, 'No crash on empty report');
    assertRange(result.overall, 0, 10, 'Overall score in valid range (0-10)');
    assert(Object.keys(result.categories).length > 0, 'Has category results');

    // Check all categories have scores
    for (const [name, cat] of Object.entries(result.categories)) {
      if (cat.score === -1) continue; // excluded
      assertRange(cat.score, 0, 10, `Category ${name} score in range`);
    }
  } catch (e: any) {
    assert(false, `Empty report threw: ${e.message}`);
  }
}

// --- Full article report ---
console.log('\n── Full Article Report ──');
{
  const report = makeFullReport();
  const result = calculateDetailedContentScore(report);

  // All 5 categories should be active for Article page type
  assert(result.categories['Density']?.score > 0, 'Density category active');
  assert(result.categories['Factuality']?.score > 0, 'Factuality category active');
  assert(result.categories['Structure']?.score > 0, 'Structure category active');
  assert(result.categories['Freshness']?.score > 0, 'Freshness category active');
  assert(result.categories['Uniqueness']?.score > 0, 'Uniqueness category active');

  // Verify weights are original (no redistribution for articles)
  assertApprox(result.categories['Density'].weight, 0.32, 0.001, 'Density weight unchanged for article');
  assertApprox(result.categories['Freshness'].weight, 0.13, 0.001, 'Freshness weight unchanged for article');

  // Good content should score reasonably high
  assertRange(result.overall, 4, 10, 'Full article overall score reasonable');

  // Author modifier should be positive (has author)
  assert(result.modifiers.author > 0, `Author modifier positive (${result.modifiers.author})`);
}

// --- Homepage (Freshness excluded) ---
console.log('\n── Homepage — Freshness Exclusion ──');
{
  const report = makeHomepageReport();
  const result = calculateDetailedContentScore(report);

  assert(result.categories['Freshness']?.score === -1, 'Freshness excluded for homepage');
  assert(result.categories['Freshness']?.weight === 0, 'Freshness weight = 0 for homepage');
  assert(result.isHomepageOptimized === true, 'isHomepageOptimized = true');

  // Remaining weights should redistribute
  const activeWeightSum = Object.values(result.categories)
    .filter(c => c.score !== -1)
    .reduce((s, c) => s + c.weight, 0);
  assertApprox(activeWeightSum, 1.0, 0.01, 'Active weights redistribute to sum ~1.0');

  // Density should get higher adjusted weight
  assert(result.categories['Density'].weight > 0.30, 'Density weight increased after redistribution');
}

// --- Product page (Freshness excluded via pageType) ---
console.log('\n── Product Page — Freshness Exclusion ──');
{
  const report = makeProductReport();
  const result = calculateDetailedContentScore(report);

  assert(result.categories['Freshness']?.score === -1, 'Freshness excluded for product page');
  assert(result.modifiers.author === 0, 'No author modifier for product page');
}

// --- Density: entity ratio ---
console.log('\n── Density Metrics ──');
{
  const highEntity = makeMinimalReport({
    deterministicData: { density_signals: { entityScore: 9, fluffScore: 9 } },
  });
  const lowEntity = makeMinimalReport({
    deterministicData: { density_signals: { entityScore: 2, fluffScore: 2 } },
  });

  const highResult = calculateDetailedContentScore(highEntity);
  const lowResult = calculateDetailedContentScore(lowEntity);

  const highDensity = highResult.categories['Density']?.score ?? 0;
  const lowDensity = lowResult.categories['Density']?.score ?? 0;
  assert(highDensity > lowDensity, `High entity/low fluff (${highDensity.toFixed(1)}) > low entity/high fluff (${lowDensity.toFixed(1)})`);
}

// --- Uniqueness: TTR ---
console.log('\n── Uniqueness Metrics ──');
{
  const highTTR = makeMinimalReport({
    deterministicData: { uniqueness_signals: { ttr: 0.7 } },
  });
  const lowTTR = makeMinimalReport({
    deterministicData: { uniqueness_signals: { ttr: 0.15 } },
  });

  const highResult = calculateDetailedContentScore(highTTR);
  const lowResult = calculateDetailedContentScore(lowTTR);

  const highScore = highResult.categories['Uniqueness']?.metrics['Lexical Diversity (TTR)'] ?? 0;
  const lowScore = lowResult.categories['Uniqueness']?.metrics['Lexical Diversity (TTR)'] ?? 0;
  assert(highScore > lowScore, `High TTR (${highScore.toFixed(1)}) > Low TTR (${lowScore.toFixed(1)})`);
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST SUITE: isHomepage
// ═══════════════════════════════════════════════════════════════════════════

console.log('\n══ isHomepage Tests ══');
{
  assert(isHomepage('https://stripe.com/') === true, 'stripe.com/ is homepage');
  assert(isHomepage('https://stripe.com') === true, 'stripe.com is homepage');
  assert(isHomepage('https://example.com/index.html') === true, '/index.html is homepage');
  assert(isHomepage('https://example.com/home') === true, '/home is homepage');
  assert(isHomepage('https://example.com/en') === true, '/en (2-letter lang) is homepage');
  assert(isHomepage('https://example.com/blog/article') === false, '/blog/article is NOT homepage');
  assert(isHomepage('https://example.com/products/123') === false, '/products/123 is NOT homepage');
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST SUITE: Crawlability Scoring (via calculateTotalAIReadinessScore)
// ═══════════════════════════════════════════════════════════════════════════

console.log('\n══ Crawlability — Total Score Tests ══');

function makeCrawlabilityReport(crawlOverrides: any = {}) {
  const defaultCrawl = {
    httpsAnalysis: { status: 'Pass', message: '', recommendation: null },
    robotsAnalysis: { status: 'Pass', message: '', recommendation: null, isAccessible: true, blockedGenerativeAgents: [], robotsUrl: '' },
    llmTxtAnalysis: { status: 'Pass', message: '', recommendation: null, isPresent: true, blocksLLMs: false, llmTxtUrl: '' },
    sitemapAnalysis: { status: 'Pass', message: '', recommendation: null, sitemapUrl: 'https://example.com/sitemap.xml', isAccessibleAndValid: true },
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

  // Calculate the overallScore for the test
  // Max possible: HTTPS(18) + robots(18) + WAF(15) + TTFB(10) + sitemap(10) + aiDir(8) + htmlSize(7) + paywall(5) + llm(4) + alt(3) + internal(2) = 100
  return makeFullReport({
    deterministicData: {
      ...makeFullReport().deterministicData,
      crawlability_analysis: defaultCrawl,
    },
  });
}

// --- All pass → high crawlability score ---
{
  const report = makeCrawlabilityReport();
  const crawl = report.deterministicData.crawlability_analysis;
  // Manually calculate expected crawl score
  // HTTPS:18 + robots:18 + WAF:15 + TTFB:10 + sitemap:10 + aiDir:8 + htmlSize:7 + paywall:5 + llm:4 + alt:3 + internal:2 = 100
  crawl.overallScore = 100;

  const total = calculateTotalAIReadinessScore(report);
  // content * 10 * 0.5 + crawl * 0.5 = content_pct * 0.5 + 100 * 0.5
  assertRange(total, 50, 100, `All-pass crawlability: total score ${total} should be 50-100`);
}

// --- WAF blocks → gate caps crawlability at 10 ---
{
  const report = makeCrawlabilityReport({
    wafAnalysis: { status: 'Fail', message: 'Blocked', blockedUserAgents: ['GPTBot', 'PerplexityBot', 'ClaudeBot'], responseCode: 403 },
  });
  report.deterministicData.crawlability_analysis.overallScore = 10; // gate-capped
  report.deterministicData.crawlability_analysis.gate = { triggered: true, level: 'fatal', cap: 10, reason: 'WAF blocks AI bots' };

  const total = calculateTotalAIReadinessScore(report);
  // crawlability = 10, so max = content*0.5 + 10*0.5 = content*0.5 + 5
  assertRange(total, 0, 55, `WAF blocked: total score ${total} should be low`);
}

// --- HTTPS missing → gate caps at 30 ---
{
  const report = makeCrawlabilityReport({
    httpsAnalysis: { status: 'Fail', message: 'No HTTPS', recommendation: null },
  });
  report.deterministicData.crawlability_analysis.overallScore = 30; // gate-capped
  report.deterministicData.crawlability_analysis.gate = { triggered: true, level: 'severe', cap: 30, reason: 'HTTPS missing' };

  const total = calculateTotalAIReadinessScore(report);
  // crawlability = 30, so total = content*0.5 + 30*0.5 = content*0.5 + 15
  assertRange(total, 0, 65, `HTTPS missing: total score ${total} capped`);
}

// --- Verify total formula ---
console.log('\n── Total Score Formula ──');
{
  // Fixed crawlability score, known content score
  const report = makeCrawlabilityReport();
  report.deterministicData.crawlability_analysis.overallScore = 80;

  const contentResult = calculateDetailedContentScore(report);
  const expectedTotal = Math.round(contentResult.overall * 10 * 0.5 + 80 * 0.5);
  const actualTotal = calculateTotalAIReadinessScore(report);

  assertApprox(actualTotal, expectedTotal, 1, `Total formula: expected ${expectedTotal}, got ${actualTotal}`);
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST SUITE: Edge Cases
// ═══════════════════════════════════════════════════════════════════════════

console.log('\n══ Edge Case Tests ══');

// --- No density_signals ---
{
  const report = makeMinimalReport({ deterministicData: {} });
  try {
    const result = calculateDetailedContentScore(report);
    assert(true, 'No density_signals: no crash');
    assertRange(result.overall, 0, 10, 'No density_signals: score in range');
  } catch (e: any) {
    assert(false, `No density_signals crashed: ${e.message}`);
  }
}

// --- No vector_consensus ---
{
  const report = makeMinimalReport({ aiPromptResults: {} });
  try {
    const result = calculateDetailedContentScore(report);
    assert(true, 'No vector_consensus: no crash');
  } catch (e: any) {
    assert(false, `No vector_consensus crashed: ${e.message}`);
  }
}

// --- No factuality_signals ---
{
  const report = makeMinimalReport({
    deterministicData: { density_signals: { entityScore: 5, fluffScore: 5 } },
  });
  try {
    const result = calculateDetailedContentScore(report);
    assert(true, 'No factuality_signals: no crash');
  } catch (e: any) {
    assert(false, `No factuality_signals crashed: ${e.message}`);
  }
}

// --- No heading structure ---
{
  const report = makeMinimalReport({
    deterministicData: { structural_analysis: {} },
  });
  try {
    const result = calculateDetailedContentScore(report);
    assert(true, 'No heading structure: no crash');
  } catch (e: any) {
    assert(false, `No heading structure crashed: ${e.message}`);
  }
}

// --- No freshness_signals ---
{
  const report = makeMinimalReport({
    deterministicData: { freshness_signals: {} },
  });
  try {
    const result = calculateDetailedContentScore(report);
    assert(true, 'No freshness_signals: no crash');
  } catch (e: any) {
    assert(false, `No freshness_signals crashed: ${e.message}`);
  }
}

// --- No uniqueness_signals ---
{
  const report = makeMinimalReport({
    deterministicData: { uniqueness_signals: {} },
  });
  try {
    const result = calculateDetailedContentScore(report);
    assert(true, 'No uniqueness_signals: no crash');
  } catch (e: any) {
    assert(false, `No uniqueness_signals crashed: ${e.message}`);
  }
}

// --- URL with no protocol (edge) ---
{
  const report = makeMinimalReport({ url: '' });
  try {
    const result = calculateDetailedContentScore(report);
    assert(true, 'Empty URL: no crash');
  } catch (e: any) {
    assert(false, `Empty URL crashed: ${e.message}`);
  }
}

// --- Null crawlability_analysis ---
{
  const report = makeMinimalReport({ deterministicData: {} });
  try {
    const total = calculateTotalAIReadinessScore(report);
    assert(true, 'No crawlability_analysis: no crash');
    assertRange(total, 0, 100, 'No crawlability: score in range');
  } catch (e: any) {
    assert(false, `No crawlability crashed: ${e.message}`);
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// RESULTS
// ═══════════════════════════════════════════════════════════════════════════

console.log('\n' + '═'.repeat(60));
console.log(`Results: ${passed} passed, ${failed} failed`);
if (failures.length > 0) {
  console.log('\nFailed tests:');
  failures.forEach(f => console.log(f));
}
console.log('═'.repeat(60));

process.exit(failed > 0 ? 1 : 0);
