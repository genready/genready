// ── Interfaces ────────────────────────────────────────────────────────────

export interface ContentCategory {
  name: string;
  weight: number;
  metrics: ContentSubMetric[];
  excludeForPageTypes?: string[];
  excludeForHomepage?: boolean;
}

export interface ContentSubMetric {
  name: string;
  weightInCategory: number;
  calculate: (report: any) => number; // returns 0-10
}

export interface ContentScoreResult {
  overall: number; // 0-10
  categories: Record<string, { score: number; weight: number; metrics: Record<string, number> }>;
  isHomepageOptimized: boolean;
  modifiers: { author: number; tone: number };
  /** @deprecated — kept for backward compat; use categories */
  breakdown: Record<string, number>;
}

export interface ReadinessDescription {
  text: string;
  color: string;
}



// ── Helpers ───────────────────────────────────────────────────────────────

function interpolateScore(value: number, points: [number, number][]): number {
  if (value <= points[0][0]) return points[0][1];
  if (value >= points[points.length - 1][0]) return points[points.length - 1][1];
  for (let i = 0; i < points.length - 1; i++) {
    const [x0, y0] = points[i];
    const [x1, y1] = points[i + 1];
    if (value >= x0 && value <= x1) {
      const t = (value - x0) / (x1 - x0);
      return y0 + t * (y1 - y0);
    }
  }
  return points[points.length - 1][1];
}

// ── Page type exclusion list ──────────────────────────────────────────────

const FRESHNESS_EXCLUDED_PAGE_TYPES = [
  'Product', 'CategoryPage', 'CollectionPage', 'SearchResultsPage',
  'ContactPage', 'CheckoutPage', 'HomePage', 'LandingPage',
  'LocalBusiness', 'Organization', 'Service', 'SoftwareApplication',
  'MobileApplication', 'WebApplication', 'RealEstateListing', 'Vehicle',
  'JobPosting', 'Event', 'FAQPage',
];

// ── isHomepage ────────────────────────────────────────────────────────────

export const isHomepage = (url: string): boolean => {
  try {
    const parsed = new URL(url);
    const pathname = parsed.pathname.toLowerCase();
    if (
      pathname === '/' || pathname === '' ||
      pathname === '/index.html' || pathname === '/index.htm' ||
      pathname === '/index.php' || pathname === '/home' ||
      pathname === '/home.html' || pathname === '/default.html' ||
      pathname === '/default.htm' || pathname === '/main.html' ||
      pathname === '/index'
    ) return true;
    const pathParts = pathname.split('/').filter(p => p.length > 0);
    if (pathParts.length === 0) return true;
    if (pathParts.length === 1 && pathParts[0].length <= 3) return true;
    return false;
  } catch { return false; }
};

// ── Metric calculation functions ──────────────────────────────────────────

function calcEntityRatio(report: any): number {
  const ds = (report.deterministicData as any)?.density_signals;
  if (!ds) return 5; // neutral fallback
  return Math.max(1, Math.min(10, ds.entityScore ?? 5));
}

function calcFluffPenalty(report: any): number {
  const ds = (report.deterministicData as any)?.density_signals;
  if (!ds) return 5;
  return Math.max(1, Math.min(10, ds.fluffScore ?? 5));
}

function calcOutboundCitationDensity(report: any): number {
  const ARTICLE_PAGE_TYPES = ['Article', 'BlogPosting', 'NewsArticle', 'HowTo', 'Review', 'TechArticle', 'ScholarlyArticle', 'Report', 'WebPage'];
  const pageType = (report.deterministicData as any)?.enhanced_schema_analysis?.likelyPageType || '';
  const hasAuthor = !!(report.deterministicData as any)?.enhanced_schema_analysis?.author;
  const hasPublishedDate = !!(report.deterministicData as any)?.enhanced_schema_analysis?.datePublished;
  const isArticleLike = ARTICLE_PAGE_TYPES.includes(pageType) || (!pageType && (hasAuthor || hasPublishedDate));

  const articleCurve: [number, number][] = [[0, 1], [0.5, 3], [1.0, 5], [2.0, 7], [3.0, 9], [5.0, 10]];
  const nonArticleCurve: [number, number][] = [[0, 3], [1.0, 5], [3.0, 6], [5.0, 7], [10.0, 8], [20.0, 9]];
  const curve = isArticleLike ? articleCurve : nonArticleCurve;

  const fs = (report.deterministicData as any)?.factuality_signals;
  if (!fs || fs.body_external_link_density === undefined) {
    const ext = (report.deterministicData as any)?.structural_analysis?.link_analysis?.external_links || 0;
    const wc = (report.deterministicData as any)?.helpful_content_signals?.word_count || 1;
    const ratio = (ext / wc) * 1000;
    return interpolateScore(ratio, curve);
  }
  return interpolateScore(fs.body_external_link_density, curve);
}

function calcSemanticCohesion(report: any): number {
  try {
    const vc = report.aiPromptResults?.vector_consensus;
    if (!vc || vc.error || vc.score === undefined) return 5;
    return Math.max(1, Math.min(10, vc.score));
  } catch { return 5; }
}

function calcDOMHeadingCleanliness(report: any): number {
  const hs = (report.deterministicData as any)?.structural_analysis?.heading_structure;
  if (!hs) return 5;

  let score = 10;

  // Missing H1
  if ((hs.h1_count || 0) === 0) score -= 3;
  // Multiple H1s
  if ((hs.h1_count || 0) > 1) score -= 2;

  // Hierarchy violations — use pre-computed count if available
  const violations = (report.deterministicData as any)?.structural_signals?.heading_hierarchy_violations;
  if (violations !== undefined) {
    score -= violations * 1.5;
  } else {
    // Fallback: use proper_hierarchy boolean
    if (hs.proper_hierarchy === false) score -= 3;
  }

  // Duplicate heading count if available
  const dupes = (report.deterministicData as any)?.structural_signals?.duplicate_heading_count;
  if (dupes !== undefined) {
    score -= dupes * 0.5;
  }

  return Math.max(1, Math.min(10, score));
}

function calcTableListDensity(report: any): number {
  const ss = (report.deterministicData as any)?.structural_signals;
  if (!ss || ss.table_list_density === undefined) {
    // Fallback: use old counts
    const lists = (report.deterministicData as any)?.helpful_content_signals?.lists_count || 0;
    const tables = (report.deterministicData as any)?.helpful_content_signals?.table_count || 0;
    if (lists === 0 && tables === 0) return 1;
    // rough heuristic
    const score = Math.min(10, 1 + (lists * 0.5) + (tables * 1.5));
    return score;
  }
  return interpolateScore(ss.table_list_density, [
    [0, 1], [2, 3], [5, 5], [10, 7], [15, 9], [20, 10],
  ]);
}

function calcJsonLdSchema(report: any): number {
  const enhanced = (report.deterministicData as any)?.enhanced_schema_analysis;
  const basic = (report.deterministicData as any)?.schema_analysis;

  // Check enhanced first
  if (enhanced) {
    const hasSchema = enhanced.schemas && enhanced.schemas.length > 0;
    if (!hasSchema) {
      // Check basic
      if (basic?.structured_data_present) {
        return basic.schema_errors?.length > 0 ? 4 : 10;
      }
      return 1;
    }
    // Has schemas — check validity
    const errors = enhanced.validationErrors || basic?.schema_errors || [];
    if (errors.length > 0) return 4;
    return 10;
  }

  if (basic) {
    if (!basic.structured_data_present) return 1;
    if (basic.schema_errors?.length > 0) return 4;
    return 10;
  }

  return 1;
}

function calcMetadataQuality(report: any): number {
  const data = report.deterministicData as any;

  // Meta Description quality
  const metaLen = data?.technical_trust_signals?.meta_description_length ?? -1;
  let metaScore: number;
  if (metaLen === -1) {
    metaScore = data?.technical_trust_signals?.meta_description_present ? 6 : 1;
  } else if (metaLen === 0) metaScore = 1;
  else if (metaLen < 50) metaScore = 3;
  else if (metaLen < 120) metaScore = 6;
  else if (metaLen <= 160) metaScore = 10;
  else if (metaLen <= 200) metaScore = 7;
  else metaScore = 4;

  // OG completeness
  const og = data?.technical_trust_signals?.og_completeness;
  let ogScore = 1;
  if (og) {
    const fields = [og.has_og_title, og.has_og_description, og.has_og_image, og.has_og_url, og.has_og_type];
    const present = fields.filter(Boolean).length;
    const twitterBonus = og.has_twitter_card ? 1 : 0;
    ogScore = Math.min(10, (present === 0 ? 1 : 1 + present * 1.8) + twitterBonus);
  }

  // Semantic HTML
  const sem = data?.structural_analysis?.semantic_elements;
  let semScore = 1;
  if (sem) {
    const typesUsed = [
      sem.article_count > 0, sem.section_count > 0, sem.figure_count > 0,
      sem.figcaption_count > 0, sem.aside_count > 0, sem.details_count > 0,
    ].filter(Boolean).length;
    if (typesUsed === 0) semScore = 1;
    else if (typesUsed === 1) semScore = 4;
    else if (typesUsed === 2) semScore = 6;
    else if (typesUsed === 3) semScore = 7.5;
    else if (typesUsed === 4) semScore = 8.5;
    else semScore = 10;
  }

  return (metaScore + ogScore + semScore) / 3;
}

function calcMetadataFreshness(report: any): number {
  const publishedDate = report.contentPublishedDate;
  const lastUpdatedDate = report.contentLastUpdatedDate;

  let mostRecentDate: Date | null = null;

  if (lastUpdatedDate) {
    try {
      const d = new Date(lastUpdatedDate);
      if (!isNaN(d.getTime())) mostRecentDate = d;
    } catch {}
  }
  if (publishedDate) {
    try {
      const d = new Date(publishedDate);
      if (!isNaN(d.getTime()) && (!mostRecentDate || d > mostRecentDate)) {
        mostRecentDate = d;
      }
    } catch {}
  }

  if (!mostRecentDate) return 5; // neutral

  const now = new Date();
  const daysOld = Math.floor((now.getTime() - mostRecentDate.getTime()) / (1000 * 60 * 60 * 24));
  if (daysOld < 0) return 5;
  const score = Math.max(0, 1 - (daysOld / 365)) * 10;
  return Math.max(0, Math.min(10, score));
}

function calcTemporalWordDensity(report: any): number {
  const fs = (report.deterministicData as any)?.freshness_signals;
  if (!fs || fs.temporal_word_density === undefined) return 2; // no data
  return interpolateScore(fs.temporal_word_density, [
    [0, 2], [0.5, 4], [1.0, 6], [2.0, 8], [3.0, 10],
  ]);
}

function calcLexicalDiversity(report: any): number {
  const us = (report.deterministicData as any)?.uniqueness_signals;
  if (!us || us.ttr === undefined) return 5;
  // TTR: 0-1 range. Higher = more diverse vocabulary.
  // Typical web content: 0.3-0.7
  return interpolateScore(us.ttr * 100, [
    [0, 1], [20, 3], [35, 5], [50, 7], [65, 9], [80, 10],
  ]);
}

function calcSentenceRedundancy(report: any): number {
  const sr = (report.deterministicData as any)?.sentence_redundancy
    || report.aiPromptResults?.sentence_redundancy;
  if (!sr || sr.error || !sr.totalSentences) return 5;
  // Lower redundancy = better score. Score based on % NOT redundant.
  const goodPct = 100 - sr.redundantPct;
  return interpolateScore(goodPct, [
    [50, 1], [60, 3], [70, 5], [80, 7], [90, 9], [100, 10],
  ]);
}

function calcSentenceInformationDensity(report: any): number {
  const ds = (report.deterministicData as any)?.density_signals;
  if (!ds?.sentenceDensity) return 5;
  // Score based on percentage of high-density sentences
  return interpolateScore(ds.sentenceDensity.highPct, [
    [0, 1], [10, 3], [20, 5], [30, 7], [40, 8], [50, 9], [60, 10],
  ]);
}

function calcFrontLoadedDensity(report: any): number {
  const fl = (report.deterministicData as any)?.front_loaded_density;
  if (!fl || !fl.totalSections) return 5;
  const pct = (fl.frontLoadedSections / fl.totalSections) * 100;
  return interpolateScore(pct, [
    [0, 1], [20, 3], [40, 5], [60, 7], [80, 9], [100, 10],
  ]);
}

function calcPronounEntityRatio(report: any): number {
  const ar = (report.deterministicData as any)?.anaphora_resolution;
  if (!ar || !ar.totalParagraphs) return 5;
  const goodPct = ((ar.totalParagraphs - ar.problematicParagraphs) / ar.totalParagraphs) * 100;
  return interpolateScore(goodPct, [
    [0, 1], [40, 3], [60, 5], [75, 7], [90, 9], [100, 10],
  ]);
}

// ── Content Categories ────────────────────────────────────────────────────

export const contentCategories: ContentCategory[] = [
  {
    name: 'Density',
    weight: 0.32,
    metrics: [
      { name: 'Entity-to-Token Ratio', weightInCategory: 0.30, calculate: calcEntityRatio },
      { name: 'Filler Words', weightInCategory: 0.25, calculate: calcFluffPenalty },
      { name: 'Sentence Information Density', weightInCategory: 0.25, calculate: calcSentenceInformationDensity },
      { name: 'Front-Loaded Density', weightInCategory: 0.20, calculate: calcFrontLoadedDensity },
    ],
  },
  {
    name: 'Factuality',
    weight: 0.25,
    metrics: [
      { name: 'Outbound Citation Density', weightInCategory: 0.35, calculate: calcOutboundCitationDensity },
      { name: 'Semantic Cohesion', weightInCategory: 0.35, calculate: calcSemanticCohesion },
      { name: 'Pronoun-to-Entity Ratio', weightInCategory: 0.30, calculate: calcPronounEntityRatio },
    ],
  },
  {
    name: 'Structure',
    weight: 0.20,
    metrics: [
      { name: 'DOM Heading Cleanliness', weightInCategory: 0.35, calculate: calcDOMHeadingCleanliness },
      { name: 'Table/List Density', weightInCategory: 0.30, calculate: calcTableListDensity },
      { name: 'JSON-LD Schema', weightInCategory: 0.20, calculate: calcJsonLdSchema },
      { name: 'Metadata Quality', weightInCategory: 0.15, calculate: calcMetadataQuality },
    ],
  },
  {
    name: 'Freshness',
    weight: 0.13,
    excludeForHomepage: true,
    excludeForPageTypes: FRESHNESS_EXCLUDED_PAGE_TYPES,
    metrics: [
      { name: 'Metadata Freshness', weightInCategory: 0.67, calculate: calcMetadataFreshness },
      { name: 'Temporal Word Density', weightInCategory: 0.33, calculate: calcTemporalWordDensity },
    ],
  },
  {
    name: 'Uniqueness',
    weight: 0.10,
    metrics: [
      { name: 'Lexical Diversity (TTR)', weightInCategory: 0.55, calculate: calcLexicalDiversity },
      { name: 'Sentence Redundancy', weightInCategory: 0.45, calculate: calcSentenceRedundancy },
    ],
  },
];



// ── Tone modifier (±1% on final) ─────────────────────────────────────────

export const calculateToneAudienceAlignment = (report: any): number => {
  const aiResults = report.aiPromptResults as Record<string, any>;
  const toneAnalysis = aiResults?.tone_analysis;
  if (!toneAnalysis?.result) return 1.0;

  try {
    const parsedToneData = typeof toneAnalysis.result === 'string'
      ? JSON.parse(toneAnalysis.result) : toneAnalysis.result;
    const toneData = parsedToneData.audience_tone_analysis || parsedToneData;
    const suitability = toneData?.suitability_assessment?.toLowerCase() || '';

    if (suitability.includes('excellent') || suitability.includes('perfect')) return 1.01;
    if (suitability.includes('good') || suitability.includes('suitable')) return 1.005;
    if (suitability.includes('fair') || suitability.includes('moderate')) return 1.0;
    if (suitability.includes('poor') || suitability.includes('mismatch')) return 0.99;
    return 1.0;
  } catch { return 1.0; }
};

// ── Main content scoring ──────────────────────────────────────────────────

export const calculateDetailedContentScore = (report: any): ContentScoreResult => {
  const url = report.url || '';
  const isHomepageUrl = isHomepage(url);
  const pageType: string = (report.deterministicData as any)?.enhanced_schema_analysis?.likelyPageType || '';

  // Determine active categories
  const activeCategories: ContentCategory[] = [];
  const excludedNames: string[] = [];

  for (const cat of contentCategories) {
    let excluded = false;
    if (isHomepageUrl && cat.excludeForHomepage) excluded = true;
    if (pageType && cat.excludeForPageTypes?.includes(pageType)) excluded = true;
    if (excluded) {
      excludedNames.push(cat.name);
    } else {
      activeCategories.push(cat);
    }
  }

  // Redistribute excluded weights proportionally
  const activeBaseWeight = activeCategories.reduce((s, c) => s + c.weight, 0);
  const categoryResults: Record<string, { score: number; weight: number; metrics: Record<string, number> }> = {};
  let overall = 0;

  for (const cat of activeCategories) {
    const adjustedWeight = activeBaseWeight > 0 ? cat.weight / activeBaseWeight : cat.weight;
    const metricScores: Record<string, number> = {};
    let catScore = 0;

    for (const metric of cat.metrics) {
      const score = Math.max(1, Math.min(10, metric.calculate(report)));
      metricScores[metric.name] = score;
      catScore += score * metric.weightInCategory;
    }

    categoryResults[cat.name] = { score: catScore, weight: adjustedWeight, metrics: metricScores };
    overall += catScore * adjustedWeight;
  }

  // Mark excluded categories
  for (const name of excludedNames) {
    categoryResults[name] = { score: -1, weight: 0, metrics: {} };
  }

  // Author modifier: +0.5 max for article pages with full author info
  let authorMod = 0;
  if (!isHomepageUrl && !FRESHNESS_EXCLUDED_PAGE_TYPES.includes(pageType)) {
    const auth = (report.deterministicData as any)?.authoritativeness_signals;
    const hasAuthor = report.contentAuthor && report.contentAuthor.trim().length > 0;
    if (hasAuthor) {
      let authorBonus = 0.15; // has author name
      if (auth?.author_bio_present) authorBonus += 0.2;
      if (auth?.contact_info_present) authorBonus += 0.1;
      if ((auth?.social_media_links || 0) > 0) authorBonus += 0.05;
      authorMod = Math.min(0.5, authorBonus);
    }
  }

  // Tone modifier: ±1%
  const toneMultiplier = calculateToneAudienceAlignment(report);
  const toneMod = (toneMultiplier - 1.0) * overall; // small adjustment

  overall = overall + authorMod + toneMod;
  overall = Math.max(0, Math.min(10, overall));

  // Build legacy breakdown
  const breakdown: Record<string, number> = {};
  for (const [catName, catResult] of Object.entries(categoryResults)) {
    for (const [metricName, metricScore] of Object.entries(catResult.metrics)) {
      breakdown[metricName] = metricScore;
    }
    breakdown[`_cat_${catName}`] = catResult.score;
  }

  return {
    overall,
    categories: categoryResults,
    isHomepageOptimized: isHomepageUrl,
    modifiers: { author: authorMod, tone: toneMod },
    breakdown,
  };
};

// ── Total score: Content 50% + Crawlability 50% ──────────────────────────

export const calculateTotalAIReadinessScore = (report: any): number => {
  const crawlabilityAnalysis = (report.deterministicData as any)?.crawlability_analysis;
  const crawlability = crawlabilityAnalysis?.overallScore || 0;
  const contentScore = calculateDetailedContentScore(report).overall * 10; // 0-100

  return Math.round(contentScore * 0.5 + crawlability * 0.5);
};



// ── Crawlability issues ───────────────────────────────────────────────────

export interface CriticalCrawlabilityIssue {
  type: 'https' | 'robots' | 'llmTxt';
  label: string;
  description: string;
}

export const getCriticalCrawlabilityIssues = (report: any): CriticalCrawlabilityIssue[] => {
  const issues: CriticalCrawlabilityIssue[] = [];
  const ca = (report.deterministicData as any)?.crawlability_analysis;
  if (!ca) return issues;

  if (ca.httpsAnalysis?.status === 'Fail') {
    issues.push({
      type: 'https',
      label: 'HTTPS Not Enabled',
      description: 'Site is not using HTTPS, which prevents secure access by AI agents.',
    });
  }
  const blocked = ca.robotsAnalysis?.blockedGenerativeAgents || [];
  if (blocked.length > 0) {
    issues.push({
      type: 'robots',
      label: 'Robots.txt Blocking AI Agents',
      description: `Your robots.txt blocks these AI agents: ${blocked.join(', ')}`,
    });
  }
  if (ca.llmTxtAnalysis?.blocksLLMs === true) {
    issues.push({
      type: 'llmTxt',
      label: 'LLM.txt Blocking Access',
      description: 'Your llm.txt file is blocking LLM crawlers from accessing your content.',
    });
  }
  return issues;
};

// ── Readiness description ─────────────────────────────────────────────────

export const getReadinessDescription = (score: number): ReadinessDescription => {
  if (score >= 80) return { text: 'Pass', color: 'text-emerald-600' };
  if (score >= 60) return { text: 'Fair', color: 'text-amber-600' };
  if (score >= 40) return { text: 'Poor', color: 'text-orange-600' };
  return { text: 'Fail', color: 'text-red-600' };
};
