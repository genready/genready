import { isNonEnglish } from './pageLanguage';
import { scoreBand, type ScoreBand } from './scoreBands';
import {
  scoreContentRepetition,
  type DuplicateSignals,
  type UniquenessSignals,
} from './contentRepetition';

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
  modifiers: { author: number; tone: number; aiText: number };
  /** @deprecated - kept for backward compat; use categories */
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
  'Product',
  'CategoryPage',
  'CollectionPage',
  'SearchResultsPage',
  'ContactPage',
  'CheckoutPage',
  'HomePage',
  'LandingPage',
  'LocalBusiness',
  'Organization',
  'Service',
  'SoftwareApplication',
  'MobileApplication',
  'WebApplication',
  'RealEstateListing',
  'Vehicle',
  'JobPosting',
  'Event',
  'FAQPage',
];

// ── isHomepage ────────────────────────────────────────────────────────────

/**
 * ISO 639-1 language codes. A single-segment path that is one of these is a
 * locale root - `example.com/en` is the English homepage - so it is scored as
 * a homepage rather than as an interior page.
 *
 * This used to be "one segment of three characters or fewer", which swept in
 * every short section name on the web: `/faq`, `/api`, `/seo`, `/dev`, `/ai`.
 * That is expensive rather than cosmetic. A page treated as the homepage has
 * the Factuality category (25% of content weight) and Freshness (9%) excluded
 * outright, so those pages were never scored on citations, cohesion or
 * recency, and the report said nothing about it.
 */
const ISO_639_1 = new Set(
  (
    'aa ab ae af ak am an ar as av ay az ba be bg bh bi bm bn bo br bs ca ce ch co cr cs cu cv cy ' +
    'da de dv dz ee el en eo es et eu fa ff fi fj fo fr fy ga gd gl gn gu gv ha he hi ho hr ht hu ' +
    'hy hz ia id ie ig ii ik io is it iu ja jv ka kg ki kj kk kl km kn ko kr ks ku kv kw ky la lb ' +
    'lg li ln lo lt lu lv mg mh mi mk ml mn mr ms mt my na nb nd ne ng nl nn no nr nv ny oc oj om ' +
    'or os pa pi pl ps pt qu rm rn ro ru rw sa sc sd se sg si sk sl sm sn so sq sr ss st su sv sw ' +
    'ta te tg th ti tk tl tn to tr ts tt tw ty ug uk ur uz ve vi vo wa wo xh yi yo za zh zu'
  ).split(' '),
);

/**
 * A locale root: a bare language code (`/en`), optionally with a region or
 * script subtag (`/en-US`, `/pt-br`, `/zh-Hans`).
 */
function isLocaleSegment(segment: string): boolean {
  const [language, ...subtags] = segment.toLowerCase().split(/[-_]/);
  if (!ISO_639_1.has(language)) return false;
  // At most one region/script subtag, and it has to look like one.
  if (subtags.length > 1) return false;
  return subtags.length === 0 || /^[a-z]{2,4}$/.test(subtags[0]);
}

export const isHomepage = (url: string): boolean => {
  try {
    const parsed = new URL(url);
    const pathname = parsed.pathname.toLowerCase();
    if (
      pathname === '/' ||
      pathname === '' ||
      pathname === '/index.html' ||
      pathname === '/index.htm' ||
      pathname === '/index.php' ||
      pathname === '/home' ||
      pathname === '/home.html' ||
      pathname === '/default.html' ||
      pathname === '/default.htm' ||
      pathname === '/main.html' ||
      pathname === '/index'
    )
      return true;
    const pathParts = pathname.split('/').filter((p) => p.length > 0);
    if (pathParts.length === 0) return true;
    if (pathParts.length === 1 && isLocaleSegment(pathParts[0])) return true;
    return false;
  } catch {
    return false;
  }
};

// ── Metric calculation functions ──────────────────────────────────────────

function calcEntityRatio(report: any): number {
  const ds = (report.deterministicData as any)?.density_signals;
  if (!ds) return 5;
  // Base: entity ratio score (0-10)
  const entityScore = ds.entityScore ?? 5;
  // Bonus: sentence-level information density (if available)
  const sentDensity = ds.sentenceDensity;
  if (sentDensity && sentDensity.highPct !== undefined) {
    // Blend: 75% entity ratio + 25% sentence density
    const sentScore = interpolateScore(sentDensity.highPct, [
      [0, 1],
      [10, 3],
      [20, 5],
      [30, 7],
      [40, 8],
      [50, 9],
      [60, 10],
    ]);
    return Math.max(1, Math.min(10, entityScore * 0.75 + sentScore * 0.25));
  }
  return Math.max(1, Math.min(10, entityScore));
}

function calcFluffPenalty(report: any): number {
  // The filler list is English: on another language it finds nothing and
  // would score a meaningless 10. Excluded instead (see pageLanguage.ts).
  if (isNonEnglish((report.deterministicData as any)?.page_language)) return -1;
  const ds = (report.deterministicData as any)?.density_signals;
  if (!ds) return 5;
  return Math.max(1, Math.min(10, ds.fluffScore ?? 5));
}

function calcOutboundCitationDensity(report: any): number {
  const ARTICLE_PAGE_TYPES = [
    'Article',
    'BlogPosting',
    'NewsArticle',
    'HowTo',
    'Review',
    'TechArticle',
    'ScholarlyArticle',
    'Report',
    'WebPage',
  ];
  const pageType =
    (report.deterministicData as any)?.enhanced_schema_analysis?.likelyPageType || '';
  const hasAuthor = !!(report.deterministicData as any)?.enhanced_schema_analysis?.author;
  const hasPublishedDate = !!(report.deterministicData as any)?.enhanced_schema_analysis
    ?.datePublished;
  const isArticleLike =
    ARTICLE_PAGE_TYPES.includes(pageType) || (!pageType && (hasAuthor || hasPublishedDate));

  const articleCurve: [number, number][] = [
    [0, 1],
    [0.5, 3],
    [1.0, 5],
    [2.0, 7],
    [3.0, 9],
    [5.0, 10],
  ];
  const nonArticleCurve: [number, number][] = [
    [0, 3],
    [1.0, 5],
    [3.0, 6],
    [5.0, 7],
    [10.0, 8],
    [20.0, 9],
  ];
  const curve = isArticleLike ? articleCurve : nonArticleCurve;

  const fs = (report.deterministicData as any)?.factuality_signals;
  if (!fs || fs.body_external_link_density === undefined) {
    const ext =
      (report.deterministicData as any)?.structural_analysis?.link_analysis?.external_links || 0;
    const wc = (report.deterministicData as any)?.helpful_content_signals?.word_count || 1;
    const ratio = (ext / wc) * 1000;
    return interpolateScore(ratio, curve);
  }
  return interpolateScore(fs.body_external_link_density, curve);
}

function calcSemanticCohesion(report: any): number {
  try {
    const vc = report.aiPromptResults?.vector_consensus;
    if (!vc || vc.score === undefined || vc.score === null) return -1; // signal: exclude from scoring
    return Math.max(1, Math.min(10, vc.score));
  } catch {
    return -1;
  }
}

function calcDOMHeadingCleanliness(report: any): number {
  const hs = (report.deterministicData as any)?.structural_analysis?.heading_structure;
  if (!hs) return 5;

  let score = 10;

  // Missing H1
  if ((hs.h1_count || 0) === 0) score -= 3;
  // Multiple H1s
  if ((hs.h1_count || 0) > 1) score -= 2;

  // Hierarchy violations - use pre-computed count if available
  const violations = (report.deterministicData as any)?.structural_signals
    ?.heading_hierarchy_violations;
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
    const score = Math.min(10, 1 + lists * 0.5 + tables * 1.5);
    return score;
  }
  return interpolateScore(ss.table_list_density, [
    [0, 1],
    [2, 3],
    [5, 5],
    [10, 7],
    [15, 9],
    [20, 10],
  ]);
}

function calcJsonLdSchema(report: any): number {
  const enhanced = (report.deterministicData as any)?.enhanced_schema_analysis;
  const basic = (report.deterministicData as any)?.schema_analysis;

  // Check enhanced first
  if (enhanced) {
    const detectedSchemas = Array.isArray(enhanced.detectedSchemas) ? enhanced.detectedSchemas : [];
    const hasSchema = detectedSchemas.length > 0;
    if (!hasSchema) {
      // Check basic
      if (basic?.structured_data_present) {
        return basic.schema_errors?.length > 0 ? 4 : 10;
      }
      return 1;
    }
    // Has schemas - check validity
    const hasSchemaErrors = detectedSchemas.some(
      (s: any) => Array.isArray(s?.errors) && s.errors.length > 0,
    );
    const errors = hasSchemaErrors ? [true] : basic?.schema_errors || [];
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
      if (!isNaN(d.getTime()) && (!mostRecentDate || d > mostRecentDate)) mostRecentDate = d;
    } catch {}
  }

  if (!mostRecentDate) return 5;

  const now = new Date();
  const daysOld = Math.floor((now.getTime() - mostRecentDate.getTime()) / (1000 * 60 * 60 * 24));
  if (daysOld < 0) return 5;
  const dateScore = Math.max(0, 1 - daysOld / 365) * 10;
  const baseScore = Math.max(0, Math.min(10, dateScore));

  // Minor bonus from temporal references (up to +1 point)
  const fs = (report.deterministicData as any)?.freshness_signals;
  const temporalDensity = fs?.temporal_word_density ?? 0;
  const temporalBonus = Math.min(1, temporalDensity * 0.4); // caps at 1.0 bonus

  return Math.max(0, Math.min(10, baseScore + temporalBonus));
}

function calcContentRepetition(report: any): number {
  const det = (report.deterministicData as any) || {};
  const us: UniquenessSignals | undefined = det.uniqueness_signals;

  // Duplicate sentences. `duplicate_signals` is the deterministic trigram
  // detector; `sentence_redundancy` is the older embedding-based field, kept so
  // reports produced before the switch still score off whatever they recorded.
  const dup: DuplicateSignals | undefined =
    det.duplicate_signals ||
    (() => {
      const legacy = det.sentence_redundancy || report.aiPromptResults?.sentence_redundancy;
      if (!legacy || legacy.error || !legacy.totalSentences) return undefined;
      return {
        duplicatePct: legacy.redundantPct,
        totalSentences: legacy.totalSentences,
        duplicateSentences: legacy.redundantCount,
        pairs: legacy.pairs,
      } as DuplicateSignals;
    })();

  return scoreContentRepetition(us, dup);
}

/**
 * AI Text score (10 = no signals, 1 = nearly every signal) -> content score
 * multiplier. Exported for the curve test.
 */
export const AI_TEXT_MULTIPLIER_CURVE: [number, number][] = [
  [1, 0.55],
  [2, 0.65],
  [3, 0.8],
  [5, 0.95],
  [7, 0.99],
  [8, 1.0],
  [10, 1.0],
];

function calcAIText(report: any): number {
  const ats = (report.deterministicData as any)?.ai_text_signals;
  if (!ats || ats.score < 0) return -1; // unavailable (e.g. too short)
  if (isNonEnglish((report.deterministicData as any)?.page_language)) return -1; // English tells only
  return ats.score;
}

// ── Content Categories ────────────────────────────────────────────────────

export const contentCategories: ContentCategory[] = [
  {
    name: 'Density',
    weight: 0.33,
    metrics: [
      { name: 'Entity-to-Token Ratio', weightInCategory: 0.55, calculate: calcEntityRatio },
      { name: 'Filler Words', weightInCategory: 0.45, calculate: calcFluffPenalty },
    ],
  },
  {
    name: 'Factuality',
    weight: 0.25,
    excludeForHomepage: true,
    excludeForPageTypes: FRESHNESS_EXCLUDED_PAGE_TYPES,
    metrics: [
      {
        name: 'Outbound Citation Density',
        weightInCategory: 0.5,
        calculate: calcOutboundCitationDensity,
      },
      { name: 'Semantic Cohesion', weightInCategory: 0.5, calculate: calcSemanticCohesion },
    ],
  },
  {
    name: 'Structure',
    weight: 0.2,
    metrics: [
      {
        name: 'DOM Heading Cleanliness',
        weightInCategory: 0.4,
        calculate: calcDOMHeadingCleanliness,
      },
      { name: 'Table/List Density', weightInCategory: 0.35, calculate: calcTableListDensity },
      { name: 'JSON-LD Schema', weightInCategory: 0.25, calculate: calcJsonLdSchema },
    ],
  },
  {
    name: 'Freshness',
    weight: 0.09,
    excludeForHomepage: true,
    excludeForPageTypes: FRESHNESS_EXCLUDED_PAGE_TYPES,
    metrics: [
      { name: 'Metadata Freshness', weightInCategory: 1.0, calculate: calcMetadataFreshness },
    ],
  },
  {
    name: 'Originality',
    weight: 0.13,
    metrics: [
      { name: 'Content Repetition', weightInCategory: 0.5, calculate: calcContentRepetition },
      { name: 'AI Text', weightInCategory: 0.5, calculate: calcAIText },
    ],
  },
];

// ── Tone modifier (±1% on final) ─────────────────────────────────────────

export const calculateToneAudienceAlignment = (report: any): number => {
  const aiResults = report.aiPromptResults as Record<string, any>;
  const toneAnalysis = aiResults?.tone_analysis;
  if (!toneAnalysis?.result) return 1.0;

  try {
    const parsedToneData =
      typeof toneAnalysis.result === 'string'
        ? JSON.parse(toneAnalysis.result)
        : toneAnalysis.result;
    const toneData = parsedToneData.audience_tone_analysis || parsedToneData;
    const suitability = toneData?.suitability_assessment?.toLowerCase() || '';

    if (suitability.includes('excellent') || suitability.includes('perfect')) return 1.01;
    if (suitability.includes('good') || suitability.includes('suitable')) return 1.005;
    if (suitability.includes('fair') || suitability.includes('moderate')) return 1.0;
    if (suitability.includes('poor') || suitability.includes('mismatch')) return 0.99;
    return 1.0;
  } catch {
    return 1.0;
  }
};

// ── Main content scoring ──────────────────────────────────────────────────

export const calculateDetailedContentScore = (report: any): ContentScoreResult => {
  const url = report.url || '';
  const isHomepageUrl = isHomepage(url);
  const pageType: string =
    (report.deterministicData as any)?.enhanced_schema_analysis?.likelyPageType || '';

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
  const categoryResults: Record<
    string,
    { score: number; weight: number; metrics: Record<string, number> }
  > = {};
  let overall = 0;

  for (const cat of activeCategories) {
    const adjustedWeight = activeBaseWeight > 0 ? cat.weight / activeBaseWeight : cat.weight;
    const metricScores: Record<string, number> = {};
    let catScore = 0;

    let activeWeightSum = 0;
    const rawScores: { name: string; score: number; weight: number }[] = [];
    for (const metric of cat.metrics) {
      const raw = metric.calculate(report);
      if (raw < 0) continue; // metric unavailable, exclude
      const score = Math.max(1, Math.min(10, raw));
      rawScores.push({ name: metric.name, score, weight: metric.weightInCategory });
      activeWeightSum += metric.weightInCategory;
    }
    // Redistribute weights proportionally among available metrics
    for (const rs of rawScores) {
      const adjustedWeight = activeWeightSum > 0 ? rs.weight / activeWeightSum : 0;
      metricScores[rs.name] = rs.score;
      catScore += rs.score * adjustedWeight;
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

  // AI-style text multiplier. Stock phrases and uniform sentences carry little
  // information, so they lower the score, but the detector reads style, not
  // authorship, and AI search engines do not demonstrably demote AI-written
  // pages. So a few signals cost little, and the cost climbs steeply only when
  // many signal families agree (the score drops below 5 only when 3+ trigger).
  // Kris, 2026-10-07: a slightly smaller penalty that grows with the signals.
  const ats = (report.deterministicData as any)?.ai_text_signals;
  let aiTextMod = 0;
  // English tells only: a page the metric leaves out must not pay its penalty.
  const english = !isNonEnglish((report.deterministicData as any)?.page_language);
  if (ats && ats.score >= 0 && english) {
    const aiTextMultiplier = interpolateScore(ats.score, AI_TEXT_MULTIPLIER_CURVE);
    const penalizedOverall = overall * aiTextMultiplier;
    aiTextMod = penalizedOverall - overall; // negative when penalizing
    overall = penalizedOverall;
  }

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
    modifiers: { author: authorMod, tone: toneMod, aiText: aiTextMod },
    breakdown,
  };
};

// ── Total score: Content 50% + Crawlability 50% ──────────────────────────

export const calculateTotalAIReadinessScore = (report: any): number => {
  const crawlabilityAnalysis = (report.deterministicData as any)?.crawlability_analysis;
  const crawlability = crawlabilityAnalysis?.overallScore || 0;
  const contentScore = calculateDetailedContentScore(report).overall * 10; // 0-100

  const base = Math.round(contentScore * 0.5 + crawlability * 0.5);

  // Agent Readiness bonus: +1 per detected standard, capped at +4. Never negative.
  // Reports without the key (all pre-existing reports) get 0 - no score drift.
  const rawBonus = (report.deterministicData as any)?.agent_readiness_analysis?.bonusPoints;
  const agentBonus =
    typeof rawBonus === 'number' && Number.isFinite(rawBonus)
      ? Math.min(4, Math.max(0, Math.round(rawBonus)))
      : 0;

  return Math.min(100, base + agentBonus);
};

// ── Crawlability issues ───────────────────────────────────────────────────

export interface CriticalCrawlabilityIssue {
  type: 'https' | 'robots';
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
      description:
        'Site is not using HTTPS. HTTPS protects your visitors, and Google uses it as a small ranking signal.',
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
  return issues;
};

// ── Readiness description ─────────────────────────────────────────────────

// The label follows the same 85/50 bands as the score ring (scoreBands.ts).
// -700 shades: the -600 ones fall under WCAG AA on white (score-color.test.ts).
const READINESS: Record<ScoreBand, ReadinessDescription> = {
  pass: { text: 'Pass', color: 'text-emerald-700' },
  fair: { text: 'Fair', color: 'text-amber-700' },
  fail: { text: 'Fail', color: 'text-red-700' },
};

export const getReadinessDescription = (score: number): ReadinessDescription => {
  return READINESS[scoreBand(score)];
};
