import { useState, useMemo } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { ClipboardCopy, Check, CheckCircle2, Square } from "lucide-react";
import type { ContentScoreResult } from "@/lib/scoring";

// ── Interfaces ────────────────────────────────────────────────────────────

export interface ChecklistItem {
  severity: "critical" | "high" | "medium" | "low";
  category: "content" | "crawlability";
  metric: string;
  problem: string;
  fix: string;
  reference?: string;
}

export interface CrawlabilityReport {
  httpsAnalysis?: { status: string; message?: string };
  robotsAnalysis?: {
    status: string;
    blockedGenerativeAgents?: string[];
  };
  sitemapAnalysis?: {
    status: string;
    isAccessibleAndValid?: boolean;
  };
  wafAnalysis?: {
    status: string;
    blockedUserAgents?: string[];
  };
  ttfbMs?: number;
  aiDirectives?: {
    noai?: boolean;
    noimageai?: boolean;
    noindex?: boolean;
    raw?: string[];
  };
  htmlSizeAnalysis?: {
    bytes?: number;
    domElements?: number;
    status?: string;
  };
  paywallDetection?: {
    detected?: boolean;
    status?: string;
  };
  altTextScore?: number;
  internalLinkScore?: number;
  gate?: {
    triggered?: boolean;
    level?: string | null;
    reason?: string | null;
  };
  overallScore?: number;
}

export interface FixChecklistProps {
  report: any;
  contentScoreData: ContentScoreResult;
  crawlabilityReport: CrawlabilityReport | null;
}

// ── Severity helpers ──────────────────────────────────────────────────────

// Metric importance tiers based on actual impact on final score
type ImportanceTier = 1 | 2 | 3;

const CONTENT_METRIC_TIER: Record<string, ImportanceTier> = {
  'Entity-to-Token Ratio': 1,       // Facts & Details
  'Filler Words': 1,          // Filler Words (formerly Fluff/Bloat Penalty)
  'Semantic Cohesion': 1,            // Topic Focus
  'Outbound Citation Density': 1,    // Links to Sources
  'DOM Heading Cleanliness': 2,      // Heading Structure
  'JSON-LD Schema': 2,              // Schema Markup
  'Metadata Quality': 2,            // Meta Tags
  'Metadata Freshness': 2,          // Freshness
  'Table/List Density': 2,          // Tables & Lists
  'Sentence Information Density': 2, // Detail Per Sentence
  'Front-Loaded Density': 2,        // Key Facts First
  'Pronoun-to-Entity Ratio': 1,     // Clear Subjects
  'Sentence Redundancy': 3,         // Content Repetition
  'Lexical Diversity (TTR)': 3,     // Word Variety
  'Tone Analysis': 3,               // Writing Style
  'Temporal Word Density': 3,       // Recent References
  'author_bonus': 3,                // Author Info
};

// Severity = importance tier × score quality
//                   Score 0-3    Score 4-6    Score 7-8
// Tier 1 (Core):   Critical     High         Medium
// Tier 2 (Important): High      Medium       Low
// Tier 3 (Nice-to-have): Medium Low          skip
function tieredSeverity(score: number, tier: ImportanceTier): "critical" | "high" | "medium" | "low" | null {
  if (score >= 8) return tier <= 2 ? null : null; // good score, skip

  const scoreRange: 'bad' | 'weak' | 'okay' =
    score <= 3 ? 'bad' : score <= 6 ? 'weak' : 'okay';

  const matrix: Record<ImportanceTier, Record<'bad' | 'weak' | 'okay', "critical" | "high" | "medium" | "low" | null>> = {
    1: { bad: 'critical', weak: 'high',   okay: 'medium' },
    2: { bad: 'high',     weak: 'medium', okay: 'low' },
    3: { bad: 'medium',   weak: 'low',    okay: null },
  };

  return matrix[tier][scoreRange];
}

// Legacy wrapper for places that don't have a tier
function scoreSeverity(score: number): "critical" | "high" | "medium" | "low" | null {
  return tieredSeverity(score, 2); // default to tier 2
}

export const SEVERITY_ORDER: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };

export const SEVERITY_CONFIG = {
  critical: { emoji: "🔴", label: "Critical", bg: "bg-red-50", text: "text-red-700", border: "border-red-200" },
  high: { emoji: "🟠", label: "High", bg: "bg-orange-50", text: "text-orange-700", border: "border-orange-200" },
  medium: { emoji: "🟡", label: "Medium", bg: "bg-amber-50", text: "text-amber-700", border: "border-amber-200" },
  low: { emoji: "🔵", label: "Low", bg: "bg-blue-50", text: "text-blue-700", border: "border-blue-200" },
} as const;

// ── Content checklist generation ──────────────────────────────────────────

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
  const entityScore = getScore("Entity-to-Token Ratio");
  if (entityScore != null && Math.round(entityScore) < 8) {
    const sev = tieredSeverity(entityScore, CONTENT_METRIC_TIER['Entity-to-Token Ratio'] ?? 2)!;
    const wordCount = det?.helpful_content_signals?.word_count;
    const entityCount = det?.entity_analysis?.entity_count ?? det?.entity_analysis?.total_entities;
    const density = wordCount && entityCount ? ((entityCount / wordCount) * 100).toFixed(1) : null;
    const problemParts = [];
    if (entityCount != null && wordCount != null) {
      problemParts.push(`Only ${entityCount} entities found in ${wordCount.toLocaleString()} words${density ? ` (${density}% density)` : ""}`);
    } else {
      problemParts.push(`Entity density is low (score: ${entityScore.toFixed(1)}/10)`);
    }
    items.push({
      severity: sev,
      category: "content",
      metric: "Facts & Details",
      problem: problemParts.join(". "),
      fix: "Replace vague claims with named sources and data. For example, instead of saying 'many companies use…' — name specific companies and link to sources. Add concrete numbers, dates, and statistics.",
    });
  }

  // 2. Filler Words (formerly Fluff/Bloat Penalty)
  const fluffScore = getScore("Filler Words") ?? getScore("Fluff/Bloat Penalty");
  if (fluffScore != null && Math.round(fluffScore) < 8) {
    const sev = tieredSeverity(fluffScore, CONTENT_METRIC_TIER['Filler Words'] ?? CONTENT_METRIC_TIER['Fluff/Bloat Penalty'] ?? 2)!;
    const fluffPct = det?.density_signals?.fluffPercentage;
    const fluffWords = det?.density_signals?.fluffWords as { word: string; count: number }[] | undefined;
    const topFluff = Array.isArray(fluffWords) ? fluffWords.slice(0, 5) : [];
    const parts = [];
    if (fluffPct != null) {
      parts.push(`Fluff percentage is ${Math.round(fluffPct)}%`);
    }
    if (topFluff.length > 0) {
      const wordList = topFluff.map(f => `'${f.word}' (${f.count}×)`).join(", ");
      parts.push(`Top filler words: ${wordList}`);
    }
    if (parts.length === 0) {
      parts.push(`Fluff/bloat score is ${fluffScore.toFixed(1)}/10`);
    }
    const fixParts = ["Remove or replace these filler words."];
    if (topFluff.some(f => f.word.toLowerCase() === "very")) {
      fixParts.push("Cut 'very' + adjective into a stronger word (e.g., 'very good' → 'excellent').");
    }
    fixParts.push("Shorten sentences and replace vague words with precise alternatives.");
    items.push({
      severity: sev,
      category: "content",
      metric: "Filler Words",
      problem: parts.join(". ") + ".",
      fix: fixParts.join(" "),
    });
  }

  // 2b. Detail Per Sentence (Sentence Information Density)
  const sentDensityScore = getScore("Sentence Information Density");
  if (sentDensityScore != null && Math.round(sentDensityScore) < 8) {
    const sev = tieredSeverity(sentDensityScore, CONTENT_METRIC_TIER['Sentence Information Density'] ?? 2)!;
    const highPct = det?.density_signals?.sentenceDensity?.highPct;
    items.push({
      severity: sev,
      category: "content",
      metric: "Detail Per Sentence",
      problem: highPct != null
        ? `Only ${Math.round(highPct)}% of sentences are information-rich (high entity density).`
        : `Sentence information density score is ${sentDensityScore.toFixed(1)}/10.`,
      fix: "Replace vague filler sentences with ones containing specific names, numbers, or facts. Merge thin sentences into adjacent information-rich ones.",
    });
  }

  // 2c. Key Facts First (Front-Loaded Density)
  const frontLoadedScore = getScore("Front-Loaded Density");
  if (frontLoadedScore != null && Math.round(frontLoadedScore) < 8) {
    const sev = tieredSeverity(frontLoadedScore, CONTENT_METRIC_TIER['Front-Loaded Density'] ?? 2)!;
    const flData = det?.front_loaded_density;
    const flFront = flData?.frontLoadedSections ?? 0;
    const flTotal = flData?.totalSections ?? 0;
    items.push({
      severity: sev,
      category: "content",
      metric: "Key Facts First",
      problem: flTotal > 0
        ? `Only ${flFront} of ${flTotal} sections lead with their key facts.`
        : `Front-loaded density score is ${frontLoadedScore.toFixed(1)}/10.`,
      fix: "Put the most important fact or claim in the first 1-2 sentences of each section. Lead with the answer, then provide context.",
    });
  }

  // 2d. Clear Subjects (Pronoun-to-Entity Ratio)
  const pronounScore = getScore("Pronoun-to-Entity Ratio");
  if (pronounScore != null && Math.round(pronounScore) < 8) {
    const sev = tieredSeverity(pronounScore, CONTENT_METRIC_TIER['Pronoun-to-Entity Ratio'] ?? 2)!;
    const arData = det?.anaphora_resolution;
    const problematic = arData?.problematicParagraphs ?? 0;
    items.push({
      severity: sev,
      category: "content",
      metric: "Clear Subjects",
      problem: problematic > 0
        ? `${problematic} paragraph${problematic !== 1 ? "s" : ""} rely on ambiguous pronouns without naming the subject.`
        : `Pronoun-to-entity ratio score is ${pronounScore.toFixed(1)}/10.`,
      fix: "Re-state the subject name at least once per paragraph. Avoid starting paragraphs with 'It' or 'This' without context — AI chunks text by paragraphs and each chunk should be self-contained.",
    });
  }

  // 2e. Content Repetition (Sentence Redundancy)
  const redundancyScore = getScore("Sentence Redundancy");
  if (redundancyScore != null && Math.round(redundancyScore) < 8) {
    const sev = tieredSeverity(redundancyScore, CONTENT_METRIC_TIER['Sentence Redundancy'] ?? 3)!;
    const srData = det?.sentence_redundancy;
    const redundantPct = srData?.redundantPct ?? 0;
    items.push({
      severity: sev,
      category: "content",
      metric: "Content Repetition",
      problem: redundantPct > 0
        ? `${Math.round(redundantPct)}% of adjacent sentences are semantically redundant.`
        : `Sentence redundancy score is ${redundancyScore.toFixed(1)}/10.`,
      fix: "Review flagged sentence pairs — if two consecutive sentences say the same thing, merge them into one stronger sentence or cut the weaker one.",
    });
  }

  // 3. Links to Sources (Outbound Citation Density)
  const citationScore = getScore("Outbound Citation Density");
  if (citationScore != null && Math.round(citationScore) < 8) {
    const sev = tieredSeverity(citationScore, CONTENT_METRIC_TIER['Outbound Citation Density'] ?? 2)!;
    const extLinks = det?.structural_analysis?.link_analysis?.external_links ?? det?.factuality_signals?.body_external_links ?? 0;
    const wordCount = det?.helpful_content_signals?.word_count;
    const linkContext = wordCount ? ` in ${wordCount.toLocaleString()} words` : "";
    items.push({
      severity: sev,
      category: "content",
      metric: "Links to Sources",
      problem: `Only ${extLinks} outbound link${extLinks !== 1 ? "s" : ""}${linkContext}.`,
      fix: "Add 3–5 citations to authoritative sources. Link to studies, official documentation, or industry reports that support your claims.",
    });
  }

  // 4. Topic Focus (Semantic Cohesion)
  const cohesionScore = getScore("Semantic Cohesion");
  if (cohesionScore != null && Math.round(cohesionScore) < 8) {
    const sev = tieredSeverity(cohesionScore, CONTENT_METRIC_TIER['Semantic Cohesion'] ?? 2)!;
    const headingDetails = det?.structural_signals?.heading_details as { level: number; text: string; issue?: string }[] | undefined;
    const h1Entry = Array.isArray(headingDetails) ? headingDetails.find(h => h.level === 1) : null;
    let topicProblem: string;
    if (h1Entry) {
      const otherHeadings = headingDetails!.filter(h => h.level > 1).map(h => h.text);
      // Just reference the H1 and list headings for context
      topicProblem = `Your page title is "${h1Entry.text}" — topic coherence score is ${cohesionScore.toFixed(1)}/10.${otherHeadings.length > 0 ? ` Sections: ${otherHeadings.slice(0, 5).map(t => `"${t}"`).join(", ")}${otherHeadings.length > 5 ? ` (+${otherHeadings.length - 5} more)` : ""}.` : ""}`;
    } else {
      topicProblem = `Topic coherence score is ${cohesionScore.toFixed(1)}/10.`;
    }
    items.push({
      severity: sev,
      category: "content",
      metric: "Topic Focus",
      problem: topicProblem,
      fix: "Ensure all sections directly support your main topic. Consider moving unrelated content to separate pages.",
    });
  }

  // 5. Heading Structure (DOM Heading Cleanliness)
  const headingScore = getScore("DOM Heading Cleanliness");
  if (headingScore != null && Math.round(headingScore) < 8) {
    const sev = tieredSeverity(headingScore, CONTENT_METRIC_TIER['DOM Heading Cleanliness'] ?? 2)!;
    const h1 = det?.structural_analysis?.heading_structure?.h1_count;
    const h2 = det?.structural_analysis?.heading_structure?.h2_count;
    const properHierarchy = det?.structural_analysis?.heading_structure?.proper_hierarchy;
    const headingDetails = det?.structural_signals?.heading_details as { level: number; text: string; issue?: string }[] | undefined;
    const duplicateHeadings = det?.structural_signals?.duplicate_headings as string[] | undefined;
    const parts = [];
    if (h1 != null && h1 !== 1) parts.push(`Found ${h1} H1 tag${h1 !== 1 ? "s" : ""} (should be exactly 1)`);
    if (properHierarchy === false) parts.push("Heading hierarchy is broken");
    if (h2 != null && h2 === 0) parts.push("No H2 subheadings found");
    // Reference specific heading issues
    const skipHeadings = Array.isArray(headingDetails)
      ? headingDetails.filter(h => h.issue === "hierarchy_skip").slice(0, 3)
      : [];
    if (skipHeadings.length > 0) {
      parts.push(`Hierarchy skip: ${skipHeadings.map(h => `H${h.level} "${h.text}"`).join(", ")}`);
    }
    if (Array.isArray(duplicateHeadings) && duplicateHeadings.length > 0) {
      parts.push(`Duplicate headings: ${duplicateHeadings.slice(0, 3).map(h => `"${h}"`).join(", ")}`);
    }
    // Build specific fix
    const fixParts = ["Use exactly one H1, organize content with H2/H3 subheadings."];
    if (skipHeadings.length > 0) {
      fixParts.push(`Move ${skipHeadings.map(h => `"${h.text}"`).join(", ")} under a proper parent heading.`);
    }
    if (Array.isArray(duplicateHeadings) && duplicateHeadings.length > 0) {
      fixParts.push("Rename duplicate headings to be unique and descriptive.");
    }
    items.push({
      severity: sev,
      category: "content",
      metric: "Heading Structure",
      problem: parts.length > 0 ? parts.join(". ") + "." : `Heading structure score is ${headingScore.toFixed(1)}/10.`,
      fix: fixParts.join(" "),
    });
  }

  // 6. Tables and Lists (Table/List Density)
  const tableListScore = getScore("Table/List Density");
  if (tableListScore != null && Math.round(tableListScore) < 8) {
    const sev = tieredSeverity(tableListScore, CONTENT_METRIC_TIER['Table/List Density'] ?? 2)!;
    const lists = det?.helpful_content_signals?.lists_count ?? 0;
    const tables = det?.helpful_content_signals?.table_count ?? 0;
    const tlWordCount = det?.helpful_content_signals?.word_count;
    const wordCtx = tlWordCount ? ` in ${tlWordCount.toLocaleString()} words of content` : "";
    items.push({
      severity: sev,
      category: "content",
      metric: "Tables and Lists",
      problem: `Only ${lists} list${lists !== 1 ? "s" : ""} and ${tables} table${tables !== 1 ? "s" : ""}${wordCtx}.`,
      fix: "Break up long paragraphs into bullet lists. Add comparison tables where you discuss multiple options or features.",
    });
  }

  // 7. Schema Markup (JSON-LD Schema)
  const schemaScore = getScore("JSON-LD Schema");
  if (schemaScore != null && Math.round(schemaScore) < 8) {
    const sev = tieredSeverity(schemaScore, CONTENT_METRIC_TIER['JSON-LD Schema'] ?? 2)!;
    const enhancedSchema = det?.enhanced_schema_analysis;
    const detectedSchemas = enhancedSchema?.detectedSchemas as { type: string }[] | undefined;
    const likelyType = enhancedSchema?.likelyPageType as string | undefined;
    const missingForEligibility = enhancedSchema?.richResultEligibility?.missingForEligibility as string[] | undefined;
    const schemas = det?.schema_analysis?.detected_types ?? detectedSchemas ?? [];
    const schemaNames = Array.isArray(schemas) ? schemas.map((s: any) => s?.type || s).filter(Boolean) : [];

    let schemaProblem: string;
    if (likelyType && schemaNames.length > 0) {
      schemaProblem = `Page detected as "${likelyType}" but ${schemaNames.includes(likelyType) ? "schema needs improvement" : `missing ${likelyType} schema`}. Found: ${schemaNames.join(", ")}.`;
    } else if (likelyType) {
      schemaProblem = `Page detected as "${likelyType}" but no matching schema markup found.`;
    } else if (schemaNames.length > 0) {
      schemaProblem = `Detected schemas: ${schemaNames.join(", ")}, but implementation needs improvement.`;
    } else {
      schemaProblem = "No Article/WebPage schema markup found.";
    }
    if (Array.isArray(missingForEligibility) && missingForEligibility.length > 0) {
      schemaProblem += ` Missing for rich results: ${missingForEligibility.slice(0, 5).join(", ")}.`;
    }

    const schemaType = likelyType || "Article";
    items.push({
      severity: sev,
      category: "content",
      metric: "Schema Markup",
      problem: schemaProblem,
      fix: `Add ${schemaType} JSON-LD with these fields: headline, author, datePublished, dateModified.${Array.isArray(missingForEligibility) && missingForEligibility.length > 0 ? ` Include: ${missingForEligibility.slice(0, 5).join(", ")}.` : ""}`,
    });
  }

  // 8. Meta Tags (Metadata Quality)
  const metaScore = getScore("Metadata Quality");
  if (metaScore != null && Math.round(metaScore) < 8) {
    const sev = tieredSeverity(metaScore, CONTENT_METRIC_TIER['Metadata Quality'] ?? 2)!;
    const metaLen = det?.technical_trust_signals?.meta_description_length;
    const og = det?.technical_trust_signals?.og_completeness;
    const parts = [];
    if (metaLen != null) {
      if (metaLen === 0) parts.push("No meta description found");
      else if (metaLen < 120) parts.push(`Meta description is ${metaLen} chars (too short — aim for 150-160)`);
      else if (metaLen > 160) parts.push(`Meta description is ${metaLen} chars (too long — aim for 150-160)`);
      // 120-160 range is fine, don't flag the length
    }
    const missing: string[] = [];
    if (og) {
      if (!og.has_og_image) missing.push("og:image");
      if (!og.has_og_title) missing.push("og:title");
      if (!og.has_og_description) missing.push("og:description");
    }
    if (missing.length > 0) parts.push(`Missing: ${missing.join(", ")}`);
    // Build specific fix
    const metaFixParts: string[] = [];
    if (metaLen != null && metaLen < 120) {
      metaFixParts.push(`Your meta description is ${metaLen} chars — write a compelling 150–160 character description.`);
    } else if (metaLen != null && metaLen > 160) {
      metaFixParts.push(`Your meta description is ${metaLen} chars — trim to 150–160 characters.`);
    }
    if (missing.length > 0) {
      metaFixParts.push(`Add missing Open Graph tags: ${missing.join(", ")}.`);
    }
    if (metaFixParts.length === 0) {
      metaFixParts.push("Improve metadata completeness — add Open Graph tags and semantic HTML elements.");
    }
    items.push({
      severity: sev,
      category: "content",
      metric: "Meta Tags",
      problem: parts.length > 0 ? parts.join(". ") + "." : `Metadata quality score is ${metaScore.toFixed(1)}/10.`,
      fix: metaFixParts.join(" "),
    });
  }

  // 9. Freshness (Metadata Freshness)
  const freshnessScore = getScore("Metadata Freshness");
  if (freshnessScore != null && Math.round(freshnessScore) < 8) {
    const sev = tieredSeverity(freshnessScore, CONTENT_METRIC_TIER['Metadata Freshness'] ?? 2)!;
    const pubDate = report?.contentPublishedDate;
    const updDate = report?.contentLastUpdatedDate;
    let problem: string;
    if (updDate) {
      const daysAgo = Math.floor((Date.now() - new Date(updDate).getTime()) / (1000 * 60 * 60 * 24));
      problem = `Last updated ${daysAgo} day${daysAgo !== 1 ? "s" : ""} ago.`;
    } else if (pubDate) {
      const daysAgo = Math.floor((Date.now() - new Date(pubDate).getTime()) / (1000 * 60 * 60 * 24));
      problem = `Published ${daysAgo} day${daysAgo !== 1 ? "s" : ""} ago with no update date.`;
    } else {
      problem = "No publish or update date found in page metadata.";
    }
    items.push({
      severity: sev,
      category: "content",
      metric: "Freshness",
      problem,
      fix: "Update the page content and set dateModified to today's date in your schema markup. Add both datePublished and dateModified to your structured data.",
    });
  }

  // 10. Recent References (Temporal Word Density)
  const temporalScore = getScore("Temporal Word Density");
  if (temporalScore != null && Math.round(temporalScore) < 8) {
    const sev = tieredSeverity(temporalScore, CONTENT_METRIC_TIER['Temporal Word Density'] ?? 2)!;
    const temporalRefs = det?.freshness_signals?.temporal_references;
    const currentYear = new Date().getFullYear();
    items.push({
      severity: sev,
      category: "content",
      metric: "Recent References",
      problem: temporalRefs != null
        ? `Only ${temporalRefs} time reference${temporalRefs !== 1 ? "s" : ""} found in your content.`
        : `Temporal relevance score is ${temporalScore.toFixed(1)}/10.`,
      fix: `Add current year references (e.g., "In ${currentYear}…"), mention recent dates, and include phrases like "as of ${new Date().toLocaleDateString("en-US", { month: "long", year: "numeric" })}" where relevant.`,
    });
  }

  // 11. Word Variety (Lexical Diversity)
  const lexicalScore = getScore("Lexical Diversity (TTR)");
  if (lexicalScore != null && Math.round(lexicalScore) < 8) {
    const sev = tieredSeverity(lexicalScore, CONTENT_METRIC_TIER['Lexical Diversity (TTR)'] ?? 2)!;
    const ttr = det?.uniqueness_signals?.ttr;
    const uniqueTokens = det?.uniqueness_signals?.uniqueTokens;
    const totalTokens = det?.uniqueness_signals?.totalTokens;
    let vocabProblem: string;
    if (ttr != null && uniqueTokens != null && totalTokens != null) {
      vocabProblem = `Type-token ratio is ${ttr.toFixed(2)} (${uniqueTokens.toLocaleString()} unique words out of ${totalTokens.toLocaleString()} total).`;
    } else if (ttr != null) {
      vocabProblem = `Type-token ratio is ${ttr.toFixed(2)} — vocabulary is repetitive.`;
    } else {
      vocabProblem = `Lexical diversity score is ${lexicalScore.toFixed(1)}/10.`;
    }
    items.push({
      severity: sev,
      category: "content",
      metric: "Word Variety",
      problem: vocabProblem,
      fix: "Use synonyms and vary your phrasing. Avoid repeating the same terms in consecutive paragraphs.",
    });
  }

  // 12. Author Info
  const author = report?.contentAuthor;
  if (!author) {
    // Only flag if content score is also not perfect
    const overallLow = contentScoreData?.overall != null && contentScoreData.overall < 8;
    if (overallLow) {
      items.push({
        severity: "low",
        category: "content",
        metric: "Author Info",
        problem: "No author information detected on the page.",
        fix: "Add a visible author name and bio. Include author information in your Article schema markup.",
      });
    }
  }

  return items;
}

// ── Crawlability checklist generation ─────────────────────────────────────

export function generateCrawlabilityItems(
  report: any,
  crawl: CrawlabilityReport | null,
): ChecklistItem[] {
  const items: ChecklistItem[] = [];
  if (!crawl) return items;
  const det = report?.deterministicData;

  // WAF/Firewall
  if (crawl.gate?.triggered || crawl.wafAnalysis?.status === "Fail") {
    const blocked = crawl.wafAnalysis?.blockedUserAgents ?? [];
    items.push({
      severity: "critical",
      category: "crawlability",
      metric: "Firewall",
      problem: blocked.length > 0
        ? `WAF is blocking: ${blocked.join(", ")}.`
        : "Firewall is blocking AI crawlers.",
      fix: "Whitelist AI crawler user agents in your firewall/WAF configuration.",
    });
  }

  // AI Access Rules (robots.txt)
  const blockedAgents = crawl.robotsAnalysis?.blockedGenerativeAgents ?? [];
  if (blockedAgents.length > 0) {
    items.push({
      severity: "high",
      category: "crawlability",
      metric: "AI Access Rules",
      problem: `${blockedAgents.join(", ")} ${blockedAgents.length === 1 ? "is" : "are"} blocked in robots.txt.`,
      fix: "Review your robots.txt and consider allowing AI crawlers access to your content.",
    });
  }

  // HTTPS
  if (crawl.httpsAnalysis?.status && crawl.httpsAnalysis.status !== "Pass") {
    items.push({
      severity: "critical",
      category: "crawlability",
      metric: "HTTPS",
      problem: crawl.httpsAnalysis.message || "Site is not served over HTTPS.",
      fix: "Enable HTTPS with a valid SSL certificate. Most hosting providers offer free certificates via Let's Encrypt.",
    });
  }

  // Loading Speed (TTFB) — Tier 2
  if (crawl.ttfbMs != null && crawl.ttfbMs > 500) {
    const sev = crawl.ttfbMs > 2000 ? "high" : crawl.ttfbMs > 1000 ? "medium" : "low";
    items.push({
      severity: sev,
      category: "crawlability",
      metric: "Loading Speed",
      problem: `TTFB is ${Math.round(crawl.ttfbMs).toLocaleString()}ms.${crawl.ttfbMs > 1000 ? " For comparison, fast sites respond in under 200ms." : " Aim for under 500ms."}`,
      fix: "Optimize server response time with caching, CDN, and efficient backend processing.",
    });
  }

  // Sitemap — Tier 3
  if (crawl.sitemapAnalysis && !crawl.sitemapAnalysis.isAccessibleAndValid) {
    items.push({
      severity: "low",
      category: "crawlability",
      metric: "Site Map",
      problem: "No valid XML sitemap found.",
      fix: "Create and submit an XML sitemap at /sitemap.xml to help crawlers discover your pages.",
    });
  }

  // AI Content Visibility (JS gap)
  const jsGap = det?.jsVisibilityGap;
  if (jsGap && jsGap.missingPercent != null && jsGap.missingPercent >= 10) {
    const sev = jsGap.missingPercent >= 50 ? "critical" : jsGap.missingPercent >= 30 ? "high" : "medium";
    const framework = jsGap.detectedFramework || det?.detectedFramework;
    items.push({
      severity: sev,
      category: "crawlability",
      metric: "AI Content Visibility",
      problem: `${Math.round(jsGap.missingPercent)}% of content is invisible to AI crawlers due to JavaScript rendering${framework ? ` (detected: ${framework})` : ""}.`,
      fix: "Implement server-side rendering (SSR) or static generation so content is available without JavaScript.",
    });
  }

  // Page Size
  if (crawl.htmlSizeAnalysis && crawl.htmlSizeAnalysis.status !== "Pass") {
    const kb = crawl.htmlSizeAnalysis.bytes != null ? (crawl.htmlSizeAnalysis.bytes / 1024).toFixed(0) : "?";
    const domEls = crawl.htmlSizeAnalysis.domElements;
    items.push({
      severity: "medium",
      category: "crawlability",
      metric: "Page Size",
      problem: `Page is ${kb} KB${domEls ? ` with ${domEls.toLocaleString()} DOM elements` : ""}. Aim for under 100 KB${domEls ? " and 1,500 elements" : ""}.`,
      fix: "Reduce page size by removing unused code, optimizing images, and simplifying DOM structure.",
    });
  }

  // Meta Tag Restrictions
  if (crawl.aiDirectives) {
    const restrictions: string[] = [];
    if (crawl.aiDirectives.noai) restrictions.push("noai");
    if (crawl.aiDirectives.noimageai) restrictions.push("noimageai");
    if (crawl.aiDirectives.noindex) restrictions.push("noindex");
    if (restrictions.length > 0) {
      items.push({
        severity: restrictions.includes("noindex") ? "critical" : "medium",
        category: "crawlability",
        metric: "Meta Tag Restrictions",
        problem: `Restrictive meta tags found: ${restrictions.join(", ")}.`,
        fix: "Review and remove restrictive meta tags if you want AI systems to index your content.",
      });
    }
  }

  // Paywall
  if (crawl.paywallDetection?.detected) {
    items.push({
      severity: "critical",
      category: "crawlability",
      metric: "Paywall",
      problem: "Paywall detected — AI crawlers cannot access gated content.",
      fix: "Provide a meaningful content preview or use structured data to indicate paywalled content.",
    });
  }

  // Internal Links — always low at most (only 2% of crawlability score)
  if (crawl.internalLinkScore != null && crawl.internalLinkScore < 2) {
    const intLinks = det?.structural_analysis?.link_analysis?.internal_links ?? 0;
    items.push({
      severity: "low",
      category: "crawlability",
      metric: "Internal Links",
      problem: `Only ${intLinks} internal link${intLinks !== 1 ? "s" : ""} found. Well-connected pages typically have 10–20+ internal links.`,
      fix: "Add more internal links to related pages on your site. Link to relevant articles, categories, and resource pages.",
    });
  }

  // Image Descriptions — always low at most (only 3% of crawlability score)
  if (crawl.altTextScore != null && crawl.altTextScore < 8) {
    const sev: "low" | null = crawl.altTextScore < 7 ? "low" : null;
    if (sev) {
      const altCoverage = det?.structural_analysis?.multimedia_analysis?.alt_text_coverage;
      const imgCount = det?.structural_analysis?.multimedia_analysis?.image_count;
      const coveragePct = altCoverage != null ? Math.round(altCoverage <= 1 ? altCoverage * 100 : altCoverage) : null;

      // Skip if all images already have alt text
      if (coveragePct == null || coveragePct < 100) {
        let imgProblem: string;
        if (coveragePct != null && imgCount != null && imgCount > 0) {
          const withAlt = Math.round((coveragePct / 100) * imgCount);
          imgProblem = `Only ${coveragePct}% of images have alt text (${withAlt} of ${imgCount} images).`;
        } else if (coveragePct != null) {
          imgProblem = `Alt text coverage is ${coveragePct}%.`;
        } else {
          imgProblem = `Image description score is ${crawl.altTextScore.toFixed(1)}/10.`;
        }
        items.push({
          severity: sev,
          category: "crawlability",
          metric: "Image Descriptions",
          problem: imgProblem,
          fix: "Add descriptive alt text to all images so AI systems can understand your visual content.",
        });
      }
    }
  }

  return items;
}

// ── Markdown generation ───────────────────────────────────────────────────

function generateMarkdown(items: ChecklistItem[], domain: string): string {
  const grouped = groupBySeverity(items);
  const lines: string[] = [`## Fix Checklist — ${domain}`, ""];

  for (const sev of ["critical", "high", "medium", "low"] as const) {
    const group = grouped[sev];
    if (!group || group.length === 0) continue;
    const cfg = SEVERITY_CONFIG[sev];
    lines.push(`### ${cfg.emoji} ${cfg.label}`);
    for (const item of group) {
      lines.push(`- [ ] **${item.metric}**: ${item.problem} → ${item.fix}`);
    }
    lines.push("");
  }

  return lines.join("\n").trim();
}

function groupBySeverity(items: ChecklistItem[]): Record<string, ChecklistItem[]> {
  const groups: Record<string, ChecklistItem[]> = {};
  for (const item of items) {
    if (!groups[item.severity]) groups[item.severity] = [];
    groups[item.severity].push(item);
  }
  return groups;
}

// ── Component ─────────────────────────────────────────────────────────────

export function FixChecklist({ report, contentScoreData, crawlabilityReport }: FixChecklistProps) {
  const [copied, setCopied] = useState(false);

  const items = useMemo(() => {
    const content = generateContentItems(report, contentScoreData);
    const crawl = generateCrawlabilityItems(report, crawlabilityReport);
    return [...content, ...crawl].sort(
      (a, b) => (SEVERITY_ORDER[a.severity] ?? 99) - (SEVERITY_ORDER[b.severity] ?? 99),
    );
  }, [report, contentScoreData, crawlabilityReport]);

  const grouped = useMemo(() => groupBySeverity(items), [items]);

  const domain = useMemo(() => {
    try {
      return new URL(report?.url || "").hostname;
    } catch {
      return report?.url || "unknown";
    }
  }, [report?.url]);

  const handleCopy = async () => {
    const md = generateMarkdown(items, domain);
    try {
      await navigator.clipboard.writeText(md);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // fallback
      const ta = document.createElement("textarea");
      ta.value = md;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  if (items.length === 0) {
    return (
      <Card className="mb-10 border-0 shadow-lg shadow-slate-200/50 rounded-2xl overflow-hidden">
        <CardContent className="p-8 md:p-10">
          <div className="flex items-center justify-between mb-6">
            <h3 className="text-xl font-semibold text-slate-900">Fix Checklist</h3>
          </div>
          <div className="flex flex-col items-center justify-center py-8 text-center">
            <CheckCircle2 className="w-12 h-12 text-emerald-500 mb-4" />
            <p className="text-lg font-medium text-slate-900 mb-1">Looking great!</p>
            <p className="text-slate-500">No significant issues found. Your page is well-optimized for AI readiness.</p>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card id="fix-checklist" className="mb-10 border-0 shadow-lg shadow-slate-200/50 rounded-2xl overflow-hidden">
      <CardContent className="p-8 md:p-10">
        <div className="flex items-center justify-between mb-2">
          <h3 className="text-xl font-semibold text-slate-900">Fix Checklist</h3>
          <button
            onClick={handleCopy}
            className="flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg border-2 border-slate-300 hover:border-slate-400 bg-white hover:bg-slate-50 transition-colors text-slate-700 hover:text-slate-900 shadow-sm"
          >
            {copied ? (
              <span className="text-emerald-600">Copied!</span>
            ) : (
              <span>Copy</span>
            )}
          </button>
        </div>
        <p className="text-sm text-slate-500 mb-6">Copy this checklist and paste it to your AI coding assistant or vibe coding app to fix the issues automatically.</p>

        <div className="space-y-6">
          {(["critical", "high", "medium", "low"] as const).map((sev) => {
            const group = grouped[sev];
            if (!group || group.length === 0) return null;
            const cfg = SEVERITY_CONFIG[sev];

            return (
              <div key={sev}>
                <div className="inline-flex items-center gap-1.5 mb-3 text-sm font-semibold text-slate-700">
                  <span>{cfg.emoji}</span>
                  <span>{cfg.label}</span>
                  <span className="font-normal text-slate-500">({group.length})</span>
                </div>
                <div className="space-y-1">
                  {group.map((item, idx) => (
                    <div
                      key={`${sev}-${idx}`}
                      className="flex items-start gap-2.5 py-1.5"
                    >
                      <Square className="w-3.5 h-3.5 mt-0.5 flex-shrink-0 text-slate-400" />
                      <p className="text-sm text-slate-700">
                        <span className="font-semibold text-slate-900">{item.metric}</span>
                        {" — "}{item.problem}
                        {" → "}{item.fix}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
