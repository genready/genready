/**
 * Fix checklist generation - single source of truth.
 *
 * Consolidated from two implementations that had drifted:
 *   - server/services/fixChecklistService.ts (used by domainIssuesAggregator
 *     and the public API's fixChecklist field)
 *   - client/src/components/fix-checklist.tsx (used by the single-page
 *     report screen view and the print/PDF export)
 *
 * Server wording won on every item that only differed in copy, because it
 * has the downstream consumers (domain aggregation + public API). Two
 * exceptions, decided item by item:
 *   - The Quick Wins / Top Issues block came from the client only. It reads
 *     real production data (deterministicData.content_insights.pageSummary)
 *     that the server side was computing but never surfacing - a genuine
 *     feature gap, not client cruft, so it is kept.
 *   - The Image Descriptions threshold uses the server's `< 2` gate, because
 *     altTextScore is a 0-3 scale (see server/services/crawlabilityAnalysis.ts)
 *     and the client's `< 7`/`< 8` gate assumed a 0-10 scale, a bug that made
 *     it fire far more often than intended.
 *
 * This module must stay pure: no React, no database, no Express. It is
 * imported by both the server and the browser bundle.
 */
import { recommendedPropsFor, schemaTypeFor } from './schemaTypes';
import type { ContentScoreResult } from './scoring';
import { diversityPct, hasMattr } from './contentRepetition';
import { EXTRACTABLE_CONTENT_MIN_PERCENT, measuredExtractableContent } from './extractableContent';
import { aiAgentsChecked, isTrainingBot } from './siteChecks';
import { crawlabilityScoringVersionOf } from './crawlabilityScoring';
import { BOT_REFUSAL_FIX, FIREWALL_BLOCK_FIX, REFUSED_NAMES_FIX } from './firewallCheck';
import { aiUsageChecklistEntries } from './aiUsagePreferences';

/** Headings that belong to page chrome, not to the content's sections. */
const PAGE_CHROME_HEADING =
  /^(contents|table of contents|on this page|navigation( menu)?|menu|search|page version status|related( articles| posts)?|share( this)?|footer)$/i;

// ── Interfaces ────────────────────────────────────────────────────────────

/**
 * Severity and category are shared vocabulary, not per-surface strings.
 *
 * The page-scoped checklist and the site-scoped fix plan describe the same
 * kind of thing at different scopes, so the five fields they have in common -
 * severity, category, metric, problem, fix - carry identical names and
 * identical types on both. A consumer reading one can read the other.
 */
export type Severity = 'critical' | 'high' | 'medium' | 'low';

/** Categories a single page can produce. */
export type ChecklistCategory = 'content' | 'crawlability';

/**
 * Categories the site-scoped fix plan can produce. A superset: discovery and
 * agent_readiness come from site-wide checks (llms.txt, agent standards)
 * that have no per-page equivalent, so they cannot appear in a page checklist.
 */
export type FixPlanCategory = ChecklistCategory | 'discovery' | 'agent_readiness';

export interface ChecklistItem {
  severity: Severity;
  category: ChecklistCategory;
  /**
   * Stable subject of the finding, e.g. 'Links to Sources'. The same string
   * identifies the same check in the site-scoped fix plan and keys the help
   * article lookup.
   */
  metric: string;
  problem: string;
  fix: string;
}

export type FixChecklistScope = 'full' | 'content' | 'crawlability';

// ── Schema Markup: absent or incomplete ──────────────────────────────────

/** The Schema Markup problem when a page carries no structured data at all. */
const NO_SCHEMA = 'No Article/WebPage schema markup found.';
const NO_MATCHING_SCHEMA = 'but no matching schema markup found.';

/**
 * Whether a Schema Markup item is about structured data that is not there at
 * all, rather than structured data of the wrong type or short of properties.
 * The two need different fixes and different checks: "is there any JSON-LD"
 * confirms the first and says nothing about the second.
 */
export function isSchemaAbsentProblem(problem: string): boolean {
  return problem.startsWith(NO_SCHEMA) || problem.includes(NO_MATCHING_SCHEMA);
}

// ── Severity helpers ──────────────────────────────────────────────────────

type ImportanceTier = 1 | 2 | 3;

const CONTENT_METRIC_TIER: Record<string, ImportanceTier> = {
  // Tier 1: the core citability signals. Whether an engine can extract facts
  // from the page, whether the page is about one thing, and whether it reads
  // as machine-written.
  'Entity-to-Token Ratio': 1,
  'Semantic Cohesion': 1,
  'AI Text': 1,
  // Tier 2: real signals, but a page missing them is still quotable.
  // Outbound Citation Density sat in tier 1 and so reported "critical" on any
  // page with almost no citations. Evidence matters, but a thinly-cited page
  // is not in the same class as one an engine cannot reach at all.
  'Outbound Citation Density': 2,
  // Filler Words was tier 1 for the same reason and is the weaker case still:
  // a wordy page is diluted, not unusable.
  'Filler Words': 2,
  'DOM Heading Cleanliness': 2,
  'JSON-LD Schema': 2,
  'Metadata Freshness': 2,
  'Table/List Density': 2,
  'Content Repetition': 3,
  'Tone Analysis': 3,
  author_bonus: 3,
};

export const SEVERITY_ORDER: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };

function tieredSeverity(
  score: number,
  tier: ImportanceTier,
): 'critical' | 'high' | 'medium' | 'low' | null {
  if (score >= 8) return null;

  const scoreRange: 'bad' | 'weak' | 'okay' = score <= 3 ? 'bad' : score <= 6 ? 'weak' : 'okay';

  // No content metric returns 'critical', by design.
  //
  // Every caller of this function is a content metric; crawlability severities
  // are hardcoded at their own call sites. There, 'critical' means one
  // specific thing - a condition that gates the score no matter what else is
  // true (Firewall caps the page at 10, HTTPS and Paywall at 30). A robots.txt
  // rule that caps at 50 is only 'high'.
  //
  // No content metric gates anything, so a content issue wearing the same
  // badge as an unreachable site made the word mean two different things in
  // one report, side by side once the issues list was grouped by category.
  // Tier 1 now tops out at 'high'; the tiers still rank importance below that.
  const matrix: Record<
    ImportanceTier,
    Record<'bad' | 'weak' | 'okay', 'critical' | 'high' | 'medium' | 'low' | null>
  > = {
    1: { bad: 'high', weak: 'high', okay: 'medium' },
    2: { bad: 'high', weak: 'medium', okay: 'low' },
    3: { bad: 'medium', weak: 'low', okay: null },
  };

  return matrix[tier][scoreRange];
}

const capitalize = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

// ── Content checklist generation ──────────────────────────────────────────

/**
 * How to fix the insights that have no metric of their own. Both are our own
 * measures and do not count in the score (see client/src/lib/metric-help.ts).
 */
const INSIGHT_FIXES: Readonly<Record<string, string>> = {
  'Claim Strength':
    'Put something specific in the sentences that matter: a name, a number, a date or a result, with its source. Delete sentences that say nothing specific.',
  'Thin Content':
    'If the page does not answer the question of the reader, add what is missing: numbers, dates, named examples and real cases. Do not add text only for the word count.',
};

export function generateContentItems(
  report: any,
  contentScoreData: ContentScoreResult,
): ChecklistItem[] {
  const items: ChecklistItem[] = [];
  const det = report?.deterministicData;
  const breakdown = contentScoreData?.breakdown ?? {};

  const getScore = (metricName: string): number | undefined => {
    return breakdown[metricName];
  };

  // 1. Facts & Details (Entity-to-Token Ratio)
  const entityScore = getScore('Entity-to-Token Ratio');
  if (entityScore != null && Math.round(entityScore) < 8) {
    const sev = tieredSeverity(entityScore, CONTENT_METRIC_TIER['Entity-to-Token Ratio'] ?? 2)!;
    const wordCount = det?.helpful_content_signals?.word_count;
    const entityCount = det?.entity_analysis?.entity_count ?? det?.entity_analysis?.total_entities;
    const density = wordCount && entityCount ? ((entityCount / wordCount) * 100).toFixed(1) : null;
    const problemParts = [];
    if (entityCount != null && wordCount != null) {
      problemParts.push(
        `Only ${entityCount} entities found in ${wordCount.toLocaleString()} words${density ? ` (${density}% density)` : ''}`,
      );
    } else {
      problemParts.push(`Entity density is low (score: ${entityScore.toFixed(1)}/10)`);
    }
    items.push({
      severity: sev,
      category: 'content',
      metric: 'Facts & Details',
      problem: problemParts.join('. '),
      fix: "Replace vague claims with named sources and data. For example, instead of saying 'many companies use…', name specific companies and link to sources. Add concrete numbers, dates, and statistics.",
    });
  }

  // 2. Filler Words
  const fluffScore = getScore('Filler Words') ?? getScore('Fluff/Bloat Penalty');
  if (fluffScore != null && Math.round(fluffScore) < 8) {
    const sev = tieredSeverity(fluffScore, CONTENT_METRIC_TIER['Filler Words'] ?? 2)!;
    const fluffPct = det?.density_signals?.fluffPercentage;
    const fluffWords = det?.density_signals?.fluffWords as
      { word: string; count: number }[] | undefined;
    const topFluff = Array.isArray(fluffWords) ? fluffWords.slice(0, 5) : [];
    const parts = [];
    if (fluffPct != null) {
      parts.push(`Fluff percentage is ${Math.round(fluffPct)}%`);
    }
    if (topFluff.length > 0) {
      const wordList = topFluff.map((f) => `'${f.word}' (${f.count}×)`).join(', ');
      parts.push(`Top filler words: ${wordList}`);
    }
    if (parts.length === 0) {
      parts.push(`Fluff/bloat score is ${fluffScore.toFixed(1)}/10`);
    }
    const fixParts = ['Remove or replace these filler words.'];
    if (topFluff.some((f) => f.word.toLowerCase() === 'very')) {
      fixParts.push(
        "Cut 'very' + adjective into a stronger word (e.g., 'very good' → 'excellent').",
      );
    }
    fixParts.push('Shorten sentences and replace vague words with precise alternatives.');
    items.push({
      severity: sev,
      category: 'content',
      metric: 'Filler Words',
      problem: parts.join('. ') + '.',
      fix: fixParts.join(' '),
    });
  }

  // 3. Links to Sources (Outbound Citation Density)
  const citationScore = getScore('Outbound Citation Density');
  if (citationScore != null && Math.round(citationScore) < 8) {
    const sev = tieredSeverity(
      citationScore,
      CONTENT_METRIC_TIER['Outbound Citation Density'] ?? 2,
    )!;
    // Count what the report row and the score count: source links in the
    // content. Navigation and footer links are not citations. A report from
    // before the content count was measured falls back to the whole page.
    const bodyLinks: number | undefined = det?.factuality_signals?.body_external_links;
    const inContent = bodyLinks != null;
    const links: number = inContent
      ? bodyLinks
      : (det?.structural_analysis?.link_analysis?.external_links ?? 0);
    const plural = links !== 1 ? 's' : '';
    const wordCount = det?.helpful_content_signals?.word_count;
    const words = wordCount ? wordCount.toLocaleString() : null;
    const problem = inContent
      ? `${links === 0 ? 'No' : `Only ${links}`} source link${plural} in the content${words ? ` (${words} words)` : ''}.`
      : `${links === 0 ? 'No' : `Only ${links}`} outbound link${plural}${words ? ` in ${words} words` : ''}.`;
    items.push({
      severity: sev,
      category: 'content',
      metric: 'Links to Sources',
      problem,
      fix: 'Add a link to the source where you make a claim or give a number: a study, official documentation or a report.',
    });
  }

  // 4. Topic Focus (Semantic Cohesion)
  //
  // The H1 is the main heading, not the page title (<title> is a different
  // element and often reads differently). Page chrome headings - a table of
  // contents, a navigation box, a version banner - are not sections of the
  // content, so they are left out of the list the owner is asked to review.
  const cohesionScore = getScore('Semantic Cohesion');
  if (cohesionScore != null && Math.round(cohesionScore) < 8) {
    const sev = tieredSeverity(cohesionScore, CONTENT_METRIC_TIER['Semantic Cohesion'] ?? 2)!;
    const headingDetails = det?.structural_signals?.heading_details as
      { level: number; text: string; issue?: string }[] | undefined;
    const h1Entry = Array.isArray(headingDetails)
      ? headingDetails.find((h) => h.level === 1)
      : null;
    let topicProblem: string;
    if (h1Entry) {
      const otherHeadings = headingDetails!
        .filter((h) => h.level > 1 && !PAGE_CHROME_HEADING.test(h.text.trim()))
        .map((h) => h.text);
      topicProblem = `Your main heading is "${h1Entry.text}", topic coherence score is ${cohesionScore.toFixed(1)}/10.${
        otherHeadings.length > 0
          ? ` Sections: ${otherHeadings
              .slice(0, 5)
              .map((t) => `"${t}"`)
              .join(
                ', ',
              )}${otherHeadings.length > 5 ? ` (+${otherHeadings.length - 5} more)` : ''}.`
          : ''
      }`;
    } else {
      topicProblem = `Topic coherence score is ${cohesionScore.toFixed(1)}/10.`;
    }
    items.push({
      severity: sev,
      category: 'content',
      metric: 'Topic Focus',
      problem: topicProblem,
      fix: 'Ensure all sections directly support your main topic. Consider moving unrelated content to separate pages.',
    });
  }

  // 5. Heading Structure (DOM Heading Cleanliness)
  const headingScore = getScore('DOM Heading Cleanliness');
  if (headingScore != null && Math.round(headingScore) < 8) {
    const sev = tieredSeverity(headingScore, CONTENT_METRIC_TIER['DOM Heading Cleanliness'] ?? 2)!;
    const h1 = det?.structural_analysis?.heading_structure?.h1_count;
    const h2 = det?.structural_analysis?.heading_structure?.h2_count;
    const properHierarchy = det?.structural_analysis?.heading_structure?.proper_hierarchy;
    const headingDetails = det?.structural_signals?.heading_details as
      { level: number; text: string; issue?: string }[] | undefined;
    const duplicateHeadings = det?.structural_signals?.duplicate_headings as string[] | undefined;
    const parts = [];
    if (h1 != null && h1 !== 1)
      parts.push(`Found ${h1} H1 tag${h1 !== 1 ? 's' : ''} (one is the usual form)`);
    if (properHierarchy === false) parts.push('Heading hierarchy is broken');
    if (h2 != null && h2 === 0) parts.push('No H2 subheadings found');
    const skipHeadings = Array.isArray(headingDetails)
      ? headingDetails.filter((h) => h.issue === 'hierarchy_skip').slice(0, 3)
      : [];
    if (skipHeadings.length > 0) {
      parts.push(
        `Hierarchy skip: ${skipHeadings.map((h) => `H${h.level} "${h.text}"`).join(', ')}`,
      );
    }
    if (Array.isArray(duplicateHeadings) && duplicateHeadings.length > 0) {
      parts.push(
        `Duplicate headings: ${duplicateHeadings
          .slice(0, 3)
          .map((h) => `"${h}"`)
          .join(', ')}`,
      );
    }
    const fixParts = ['Use one main heading (H1) and H2/H3 headings for the parts.'];
    if (skipHeadings.length > 0) {
      fixParts.push(
        `Move ${skipHeadings.map((h) => `"${h.text}"`).join(', ')} under a proper parent heading.`,
      );
    }
    if (Array.isArray(duplicateHeadings) && duplicateHeadings.length > 0) {
      fixParts.push('Rename duplicate headings to be unique and descriptive.');
    }
    items.push({
      severity: sev,
      category: 'content',
      metric: 'Heading Structure',
      problem:
        parts.length > 0
          ? parts.join('. ') + '.'
          : `Heading structure score is ${headingScore.toFixed(1)}/10.`,
      fix: fixParts.join(' '),
    });
  }

  // 6. Tables and Lists (Table/List Density)
  const tableListScore = getScore('Table/List Density');
  if (tableListScore != null && Math.round(tableListScore) < 8) {
    const sev = tieredSeverity(tableListScore, CONTENT_METRIC_TIER['Table/List Density'] ?? 2)!;
    const lists = det?.helpful_content_signals?.lists_count ?? 0;
    const tables = det?.helpful_content_signals?.table_count ?? 0;
    const tlWordCount = det?.helpful_content_signals?.word_count;
    const wordCtx = tlWordCount ? ` in ${tlWordCount.toLocaleString()} words of content` : '';
    items.push({
      severity: sev,
      category: 'content',
      metric: 'Tables and Lists',
      problem: `Only ${lists} list${lists !== 1 ? 's' : ''} and ${tables} table${tables !== 1 ? 's' : ''}${wordCtx}.`,
      fix: 'Use a list where the text names steps or points. Use a table where you compare options or features.',
    });
  }

  // 7. Schema Markup (JSON-LD Schema)
  const schemaScore = getScore('JSON-LD Schema');
  if (schemaScore != null && Math.round(schemaScore) < 8) {
    const sev = tieredSeverity(schemaScore, CONTENT_METRIC_TIER['JSON-LD Schema'] ?? 2)!;
    const enhancedSchema = det?.enhanced_schema_analysis;
    const detectedSchemas = enhancedSchema?.detectedSchemas as { type: string }[] | undefined;
    // "Unknown" is the classifier saying it could not tell, not a schema type.
    const rawType = enhancedSchema?.likelyPageType as string | undefined;
    const likelyType = rawType && rawType.toLowerCase() !== 'unknown' ? rawType : undefined;
    const missingForEligibility = enhancedSchema?.richResultEligibility?.missingForEligibility as
      string[] | undefined;
    const schemas = det?.schema_analysis?.detected_types ?? detectedSchemas ?? [];
    const schemaNames = Array.isArray(schemas)
      ? schemas.map((s: any) => s?.type || s).filter(Boolean)
      : [];

    let schemaProblem: string;
    if (likelyType && schemaNames.length > 0) {
      schemaProblem = `Page detected as "${likelyType}" but ${schemaNames.includes(likelyType) ? 'schema needs improvement' : `missing ${likelyType} schema`}. Found: ${schemaNames.join(', ')}.`;
    } else if (likelyType) {
      schemaProblem = `Page detected as "${likelyType}" ${NO_MATCHING_SCHEMA}`;
    } else if (schemaNames.length > 0) {
      schemaProblem = `Detected schemas: ${schemaNames.join(', ')}, but implementation needs improvement.`;
    } else {
      schemaProblem = NO_SCHEMA;
    }
    if (Array.isArray(missingForEligibility) && missingForEligibility.length > 0) {
      schemaProblem += ` Missing for rich results: ${missingForEligibility.slice(0, 5).join(', ')}.`;
    }

    const include =
      Array.isArray(missingForEligibility) && missingForEligibility.length > 0
        ? ` Include: ${missingForEligibility.slice(0, 5).join(', ')}.`
        : '';
    items.push({
      severity: sev,
      category: 'content',
      metric: 'Schema Markup',
      problem: schemaProblem,
      fix: likelyType
        ? `Add ${schemaTypeFor(likelyType)} JSON-LD with ${recommendedPropsFor(schemaTypeFor(likelyType))}.${include}`
        : `Add JSON-LD that describes the page: WebPage, or a more specific type such as Article or Product if the page is one, with name, description and dateModified.${include}`,
    });
  }

  // 8. Freshness (Metadata Freshness)
  const freshnessScore = getScore('Metadata Freshness');
  if (freshnessScore != null && Math.round(freshnessScore) < 8) {
    const sev = tieredSeverity(freshnessScore, CONTENT_METRIC_TIER['Metadata Freshness'] ?? 2)!;
    const pubDate = report?.contentPublishedDate;
    const updDate = report?.contentLastUpdatedDate;
    let problem: string;
    if (updDate) {
      const daysAgo = Math.floor(
        (Date.now() - new Date(updDate).getTime()) / (1000 * 60 * 60 * 24),
      );
      problem = `Last updated ${daysAgo} day${daysAgo !== 1 ? 's' : ''} ago.`;
    } else if (pubDate) {
      const daysAgo = Math.floor(
        (Date.now() - new Date(pubDate).getTime()) / (1000 * 60 * 60 * 24),
      );
      problem = `Published ${daysAgo} day${daysAgo !== 1 ? 's' : ''} ago with no update date.`;
    } else {
      problem = 'No publish or update date found in page metadata.';
    }
    items.push({
      severity: sev,
      category: 'content',
      metric: 'Freshness',
      problem,
      fix: 'Check the facts on the page and correct what is old. Change dateModified only after a real change. Add both datePublished and dateModified to your structured data.',
    });
  }

  // 9. Content Repetition
  // Tier 3 has no severity for an "okay" score (above 6), so a 6-7.5 score
  // clears the rounded gate yet is not an issue. Emitting it anyway put a
  // severity-less item in the domain issues list, which crashed the card.
  const contentRepScore = getScore('Content Repetition');
  const contentRepSev =
    contentRepScore != null && Math.round(contentRepScore) < 8
      ? tieredSeverity(contentRepScore, CONTENT_METRIC_TIER['Content Repetition'] ?? 3)
      : null;
  if (contentRepScore != null && contentRepSev) {
    const sev = contentRepSev;
    const dup = det?.duplicate_signals || det?.sentence_redundancy;
    const dupPct = dup?.duplicatePct ?? dup?.redundantPct ?? null;
    const usData = det?.uniqueness_signals;
    const variedPct = diversityPct(usData);
    const parts = [];
    if (variedPct != null && variedPct < 70)
      parts.push(
        hasMattr(usData)
          ? `only ${Math.round(variedPct)}% of the wording is varied`
          : `only ${Math.round(variedPct)}% of the words are distinct`,
      );
    if (dupPct) parts.push(`${Math.round(dupPct)}% of sentences repeat another sentence`);
    items.push({
      severity: sev,
      category: 'content',
      metric: 'Content Repetition',
      problem:
        parts.length > 0
          ? capitalize(parts.join(', ')) + '.'
          : `Content repetition score is ${contentRepScore.toFixed(1)}/10.`,
      fix: 'Delete or merge sentences and paragraphs that repeat the same point, or add a new fact. Do not swap words only for the score.',
    });
  }

  // 10. AI Text Detection
  const aiTextScore = getScore('AI Text');
  if (aiTextScore != null && Math.round(aiTextScore) < 7) {
    const sev = tieredSeverity(aiTextScore, CONTENT_METRIC_TIER['AI Text'] ?? 1)!;
    const aiSignals = det?.ai_text_signals;
    const phrases = (aiSignals?.topTellPhrases as string[])?.slice(0, 3) ?? [];
    const aiWords =
      (aiSignals?.topTellWords as { word: string; count: number }[])?.slice(0, 3) ?? [];
    const parts: string[] = [];
    if (phrases.length > 0) {
      parts.push(`AI-typical phrases detected: "${phrases.join('", "')}"`);
    }
    if (aiWords.length > 0) {
      parts.push(
        `overused AI vocabulary: ${aiWords.map((w) => `"${w.word}" (${w.count}×)`).join(', ')}`,
      );
    }
    items.push({
      severity: sev,
      category: 'content',
      metric: 'AI Text',
      problem:
        parts.length > 0
          ? parts.join('. ') + '.'
          : `The text has many patterns common in AI-generated writing (score: ${aiTextScore.toFixed(1)}/10).`,
      fix: 'Replace AI-typical phrases like "delve into" and "leverage" with your own words. Add your own experience and examples. The check looks at style only. It cannot tell who wrote the text.',
    });
  }

  // 11. Quick Wins & Top Issues (from content_insights.pageSummary)
  //
  // This block originated in the client-only implementation and was missing
  // from the server. It reads real production data - analysisWorker.ts
  // populates deterministicData.content_insights.pageSummary for every scan
  // - so the server side was silently discarding a signal it already had.
  // Kept as a genuine feature, not client cruft.
  const contentInsights = det?.content_insights?.pageSummary;
  if (contentInsights) {
    // Track which metric areas already have items for dedup
    const coveredMetrics = new Set(items.map((i) => i.metric));

    // Pattern-based dedup: map existing metrics to skip patterns
    // Whole words only. /table|list/ matched "extractable" and "citable", so
    // a page with a Tables and Lists item silently lost its Thin Content and
    // Claim Strength issues.
    const skipPatterns: { metric: string; patterns: RegExp }[] = [
      { metric: 'Facts & Details', patterns: /\b(entities|facts|names|numbers)\b/i },
      { metric: 'Filler Words', patterns: /\bfiller\b|\bRemove or replace\b/i },
      { metric: 'Heading Structure', patterns: /\bheadings?\b/i },
      { metric: 'Tables and Lists', patterns: /\b(tables?|lists?)\b/i },
      { metric: 'Freshness', patterns: /\b(dates|freshness)\b/i },
      { metric: 'Links to Sources', patterns: /\b(external|citations|sources)\b/i },
      { metric: 'Content Repetition', patterns: /\b(vocabulary|unique words|repetit\w*)\b/i },
      {
        metric: 'AI Text',
        patterns: /\bai.generated\b|\bai.typical\b|\bhuman.written\b|\bai.text\b/i,
      },
    ];

    const shouldSkip = (text: string): boolean => {
      for (const { metric, patterns } of skipPatterns) {
        if (coveredMetrics.has(metric) && patterns.test(text)) return true;
      }
      return false;
    };

    // Add quick wins as actionable tips
    const quickWins = contentInsights.quickWins as string[] | undefined;
    if (Array.isArray(quickWins)) {
      for (const win of quickWins) {
        if (shouldSkip(win)) continue;
        items.push({
          severity: 'medium',
          category: 'content',
          metric: 'Quick Win',
          problem: '',
          fix: win,
        });
      }
    }

    // Add top issues not already covered
    const topIssues = contentInsights.topIssues as
      { type: string; count?: number; description: string; impact: string }[] | undefined;
    if (Array.isArray(topIssues)) {
      for (const issue of topIssues) {
        if (shouldSkip(issue.description)) continue;
        if (coveredMetrics.has(issue.type)) continue;

        const impactMap: Record<string, 'high' | 'medium' | 'low'> = {
          high: 'high',
          medium: 'medium',
          low: 'low',
        };
        const severity = impactMap[issue.impact?.toLowerCase()] ?? 'medium';

        items.push({
          severity,
          category: 'content',
          metric: issue.type,
          problem: issue.description,
          fix: INSIGHT_FIXES[issue.type] ?? '',
        });
      }
    }
  }

  // 12. Author Info
  const author = report?.contentAuthor;
  if (!author) {
    const overallLow = contentScoreData?.overall != null && contentScoreData.overall < 8;
    if (overallLow) {
      items.push({
        severity: 'low',
        category: 'content',
        metric: 'Author Info',
        problem: 'No author information detected on the page.',
        fix: 'Add a visible author name and bio. Include author information in your Article schema markup.',
      });
    }
  }

  return items;
}

// ── Crawlability checklist generation ─────────────────────────────────────

export function generateCrawlabilityItems(report: any, crawl: any): ChecklistItem[] {
  const items: ChecklistItem[] = [];
  if (!crawl) return items;
  const det = report?.deterministicData;

  // WAF/Firewall.
  //
  // Read the firewall check's own verdict, never the gate reason. Inferring
  // the subsystem from `/waf|block|firewall/` on the reason string matched
  // "robots.txt blocks some AI agents", so every robots.txt gate also raised a
  // critical firewall item telling the user to edit a WAF that was not
  // involved - alongside the correct robots.txt item, for a single cause.
  const wafStatus = crawl.wafAnalysis?.status;
  if (crawl.botRefusal) {
    // Our own crawler was refused while a browser name got the page: a block
    // we measured. It caps the page at 10, like the other gates at 10.
    items.push({
      severity: 'critical',
      category: 'crawlability',
      metric: 'Firewall',
      problem: `Your site refused our crawler (HTTP ${crawl.botRefusal.status}) and served the same page to a browser name.`,
      fix: BOT_REFUSAL_FIX,
    });
  } else if (crawl.wafAnalysis?.verified === false) {
    // The check sent crawler names from our server, so a refusal is something
    // to check, not a block. Nothing to do when it could not be measured.
    const refused: string[] = crawl.wafAnalysis.blockedUserAgents ?? [];
    if (refused.length > 0) {
      items.push({
        severity: 'medium',
        category: 'crawlability',
        metric: 'Firewall',
        problem: `Your site refused ${refused.join(', ')} when we sent ${refused.length === 1 ? 'that name' : 'those names'} from our server.`,
        fix: REFUSED_NAMES_FIX,
      });
    }
  } else if (wafStatus === 'Fail' || wafStatus === 'Warn') {
    const blocked = crawl.wafAnalysis?.blockedUserAgents ?? [];
    items.push({
      severity: wafStatus === 'Fail' ? 'critical' : 'high',
      category: 'crawlability',
      metric: 'Firewall',
      problem:
        blocked.length > 0
          ? `Your firewall is turning away ${blocked.join(', ')}.`
          : 'Your firewall is turning AI crawlers away.',
      fix: FIREWALL_BLOCK_FIX,
    });
  }

  // AI Access Rules (robots.txt). A Fail (every AI agent blocked, or every
  // crawler) caps the page at 10, so it is critical like the other gates at 10.
  // An old report also names training crawlers. To block those is a choice of the
  // owner, so they are no problem on their own and in no fix.
  const blockedAgents: string[] = crawl.robotsAnalysis?.blockedGenerativeAgents ?? [];
  const blockedSearch = blockedAgents.filter((bot) => !isTrainingBot(bot));
  if (blockedSearch.length > 0) {
    items.push({
      severity: crawl.robotsAnalysis?.status === 'Fail' ? 'critical' : 'high',
      category: 'crawlability',
      metric: 'AI Access Rules',
      problem: `${blockedAgents.length} of ${aiAgentsChecked(crawl.robotsAnalysis)} AI agents we check ${blockedAgents.length === 1 ? 'is' : 'are'} blocked in robots.txt: ${blockedAgents.join(', ')}.`,
      fix: `Allow these AI search bots in robots.txt: ${blockedSearch.join(', ')}.`,
    });
  }

  // AI usage preferences: Content-Signal lines in robots.txt.
  for (const entry of aiUsageChecklistEntries(det)) {
    items.push({
      severity: entry.severity,
      category: 'crawlability',
      metric: entry.metric,
      problem: entry.problem,
      fix: entry.fix,
    });
  }

  // HTTPS
  if (crawl.httpsAnalysis?.status && crawl.httpsAnalysis.status !== 'Pass') {
    items.push({
      severity: 'critical',
      category: 'crawlability',
      metric: 'HTTPS',
      problem: crawl.httpsAnalysis.message || 'Site is not served over HTTPS.',
      fix: "Enable HTTPS with a valid SSL certificate. Most hosting providers offer free certificates via Let's Encrypt. Then redirect http:// to https://, never the other way.",
    });
  }

  // Loading Speed (server response time)
  if (crawl.ttfbMs != null && crawl.ttfbMs > 500) {
    const sev =
      crawl.ttfbMs > 2000
        ? ('high' as const)
        : crawl.ttfbMs > 1000
          ? ('medium' as const)
          : ('low' as const);
    items.push({
      severity: sev,
      category: 'crawlability',
      metric: 'Loading Speed',
      // Not labelled TTFB: the measurement is the final request, TLS included,
      // so it is a server response time rather than time to first byte. The
      // old label invited a comparison against a number the owner's own tools
      // would never reproduce.
      problem: `Your server took ${Math.round(crawl.ttfbMs).toLocaleString()}ms to respond.${crawl.ttfbMs > 1000 ? ' Fast sites answer in a few hundred milliseconds.' : ' Aim for under 500ms.'}`,
      fix: 'Optimize server response time with caching, CDN, and efficient backend processing.',
    });
  }

  // Sitemap.
  //
  // A fetch that timed out is not a sitemap that is missing. Saying "No valid
  // XML sitemap found" to someone whose large sitemap was simply slow sends
  // them to build a file they already have.
  if (crawl.sitemapAnalysis && !crawl.sitemapAnalysis.isAccessibleAndValid) {
    const unreachable = crawl.sitemapAnalysis.status === 'Warn';
    // Declared in robots.txt but not loading: the file exists, so "create
    // one at /sitemap.xml" is the wrong advice (en.wikipedia.org answers our
    // crawler with 403 on its declared sitemap).
    if (crawl.sitemapAnalysis.declared && !unreachable) {
      items.push({
        severity: 'low',
        category: 'crawlability',
        metric: 'Site Map',
        problem: `Your robots.txt points to a sitemap at ${crawl.sitemapAnalysis.sitemapUrl}, but it did not load for our crawler.`,
        fix: 'Make sure the declared sitemap URL loads for crawlers: check that it exists and that bot protection or access rules do not block it.',
      });
    } else
      items.push({
        severity: 'low',
        category: 'crawlability',
        metric: 'Site Map',
        problem: unreachable
          ? 'Could not reach your sitemap to check it, so this one is unverified.'
          : 'No valid XML sitemap found.',
        fix: unreachable
          ? 'Check that your sitemap responds quickly and reliably. A large sitemap can be slow to generate.'
          : 'Create an XML sitemap at /sitemap.xml and submit it to Google and Bing. It lists your pages and helps them find new ones.',
      });
  }

  // JavaScript Rendering Gap (JS gap)
  const jsGap = det?.jsVisibilityGap;
  if (jsGap && jsGap.missingPercent != null && jsGap.missingPercent >= 10) {
    const sev =
      jsGap.missingPercent >= 50
        ? ('critical' as const)
        : jsGap.missingPercent >= 30
          ? ('high' as const)
          : ('medium' as const);
    const framework = jsGap.detectedFramework || det?.detectedFramework;
    const replaced = jsGap.contentReplaced as { hiddenWords: number } | null | undefined;
    const missing = Math.round(jsGap.missingPercent);
    items.push({
      severity: sev,
      category: 'crawlability',
      metric: 'JavaScript Rendering Gap',
      problem: replaced
        ? `Your page replaces its content with JavaScript. The raw HTML has ${replaced.hiddenWords.toLocaleString('en-US')} words that visitors never see, and ${missing}% of what visitors see is missing from the raw HTML${framework ? ` (detected: ${framework})` : ''}.`
        : `${missing}% of content is missing from the raw HTML and appears only after JavaScript runs${framework ? ` (detected: ${framework})` : ''}.`,
      fix: replaced
        ? 'Serve the content visitors see in the raw HTML (server-side rendering or static generation). Until then, check that the text in the raw HTML is current and says what the page says. In tests, most AI crawlers read only that text.'
        : 'Implement server-side rendering (SSR) or static generation so content is available without JavaScript.',
    });
  }

  // Extractable Content: AI text extractors keep too little of the main text
  const extractable = measuredExtractableContent(det);
  if (extractable?.percent != null && extractable.percent < EXTRACTABLE_CONTENT_MIN_PERCENT) {
    const kept = extractable.extractorWords.toLocaleString('en-US');
    const total = extractable.mainTextWords.toLocaleString('en-US');
    items.push({
      severity: 'high',
      category: 'crawlability',
      metric: 'Extractable Content',
      problem: `AI text extractors keep only ${kept} of this page's ${total} words of main text (${extractable.percent}%). They skip the rest, usually because it sits in card grids or inside links.`,
      fix: "Give each item, such as a review or a card, its own <article> or <section> with a heading and <p> text, inside <main>. Link each card's title instead of wrapping the whole card in a link, and add a short written introduction to list pages.",
    });
  }

  // Page Size
  if (crawl.htmlSizeAnalysis && crawl.htmlSizeAnalysis.status !== 'Pass') {
    const kb =
      crawl.htmlSizeAnalysis.bytes != null ? (crawl.htmlSizeAnalysis.bytes / 1024).toFixed(0) : '?';
    const domEls = crawl.htmlSizeAnalysis.domElements;
    items.push({
      severity: 'medium',
      category: 'crawlability',
      metric: 'Page Size',
      problem: `Page is ${kb} KB${domEls ? ` with ${domEls.toLocaleString()} DOM elements` : ''}. Under 150 KB gets full points.`,
      fix: 'Move inline scripts, styles and images out of the HTML, and remove code that you do not use.',
    });
  }

  // Meta Tag Restrictions
  if (crawl.aiDirectives) {
    const restrictions: string[] = [];
    if (crawl.aiDirectives.noai) restrictions.push('noai');
    if (crawl.aiDirectives.noimageai) restrictions.push('noimageai');
    if (crawl.aiDirectives.noindex) restrictions.push('noindex');
    if (restrictions.length > 0) {
      items.push({
        severity: restrictions.includes('noindex') ? 'critical' : 'medium',
        category: 'crawlability',
        metric: 'Meta Tag Restrictions',
        problem: `Restrictive meta tags found: ${restrictions.join(', ')}.`,
        fix: 'Read what each tag does and remove the ones you do not want. noindex keeps the page out of Google. noai asks AI systems not to use it.',
      });
    }
  }

  // Paywall
  if (crawl.paywallDetection?.detected) {
    items.push({
      severity: 'critical',
      category: 'crawlability',
      metric: 'Paywall',
      problem: 'We found signs of a paywall. A bot without a login gets only the free part.',
      fix: 'Put a clear summary in the free part. Google recommends a free lead-in or some free articles per month. Mark the paid part with structured data (isAccessibleForFree).',
    });
  }

  // Internal Links
  if (crawl.internalLinkScore != null && crawl.internalLinkScore < 2) {
    const intLinks = det?.structural_analysis?.link_analysis?.internal_links ?? 0;
    items.push({
      severity: 'low',
      category: 'crawlability',
      metric: 'Internal Links',
      problem: `Only ${intLinks} internal link${intLinks !== 1 ? 's' : ''} found. People and bots follow these links to find more pages.`,
      fix: 'Add more internal links to related pages on your site. Link to relevant articles, categories, and resource pages.',
    });
  }

  // Image Descriptions
  //
  // altTextScore is a 0-3 scale (server/services/crawlabilityAnalysis.ts:
  // computeAltTextScore). Gate at < 2, matching that scale.
  if (crawl.altTextScore != null && crawl.altTextScore < 2) {
    const altCoverage = det?.structural_analysis?.multimedia_analysis?.alt_text_coverage;
    const imgCount = det?.structural_analysis?.multimedia_analysis?.image_count;
    const coveragePct = altCoverage != null ? Math.round(altCoverage) : null;
    // Before version 10, an empty alt text did not count.
    const counted =
      crawlabilityScoringVersionOf(crawl) < 10
        ? 'have alt text'
        : 'have alt text or are correctly marked as decorative';

    if (coveragePct == null || coveragePct < 100) {
      let imgProblem: string;
      if (coveragePct != null && imgCount != null && imgCount > 0) {
        const withAlt = Math.round((altCoverage / 100) * imgCount);
        imgProblem = `Only ${coveragePct}% of images ${counted} (${withAlt} of ${imgCount} images).`;
      } else if (coveragePct != null) {
        imgProblem = `Alt text coverage is ${coveragePct}%.`;
      } else {
        imgProblem = `Image description score is ${crawl.altTextScore.toFixed(1)}/3.`;
      }
      items.push({
        severity: 'low',
        category: 'crawlability',
        metric: 'Image Descriptions',
        problem: imgProblem,
        fix: 'Add alt text that says what each image shows. People who cannot see the image need it, and software that reads only text does too. Give a decorative image an empty alt text (alt=""). When an image is the only content of a link or button, its alt text must say where the link goes or what the button does.',
      });
    }
  }

  return items;
}

// ── Public API ────────────────────────────────────────────────────────────

/**
 * Generate the complete fix checklist for a report, respecting scope.
 * Returns items sorted by severity: critical -> high -> medium -> low.
 */
export function generateFixChecklist(
  report: any,
  contentScoreData: ContentScoreResult,
  crawlabilityReport: any,
  scope: FixChecklistScope = 'full',
): ChecklistItem[] {
  const items: ChecklistItem[] = [];

  if (scope === 'full' || scope === 'content') {
    items.push(...generateContentItems(report, contentScoreData));
  }

  if (scope === 'full' || scope === 'crawlability') {
    items.push(...generateCrawlabilityItems(report, crawlabilityReport));
  }

  // Sort by severity: critical -> high -> medium -> low
  items.sort((a, b) => (SEVERITY_ORDER[a.severity] ?? 99) - (SEVERITY_ORDER[b.severity] ?? 99));

  return items;
}
