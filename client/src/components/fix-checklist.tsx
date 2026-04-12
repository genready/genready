import { useState, useMemo } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { ClipboardCopy, Check, CheckCircle2, Square } from 'lucide-react';
import type { ContentScoreResult } from '@/lib/scoring';

// ── Interfaces ────────────────────────────────────────────────────────────

export interface ChecklistItem {
  severity: 'critical' | 'high' | 'medium' | 'low';
  category: 'content' | 'crawlability';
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
  'Entity-to-Token Ratio': 1, // Facts & Details
  'Filler Words': 1, // Filler Words
  'Semantic Cohesion': 1, // Topic Focus
  'Outbound Citation Density': 1, // Links to Sources
  'DOM Heading Cleanliness': 2, // Heading Structure
  'JSON-LD Schema': 2, // Schema Markup
  'Metadata Freshness': 2, // Freshness
  'Table/List Density': 2, // Tables & Lists
  'Content Repetition': 3, // Content Repetition
  'AI Text': 1, // AI Text Detection (high priority - heavily penalizes score)
  'Tone Analysis': 3, // Writing Style
  author_bonus: 3, // Author Info
};

// Severity = importance tier × score quality
//                   Score 0-3    Score 4-6    Score 7-8
// Tier 1 (Core):   Critical     High         Medium
// Tier 2 (Important): High      Medium       Low
// Tier 3 (Nice-to-have): Medium Low          skip
function tieredSeverity(
  score: number,
  tier: ImportanceTier,
): 'critical' | 'high' | 'medium' | 'low' | null {
  if (score >= 8) return tier <= 2 ? null : null; // good score, skip

  const scoreRange: 'bad' | 'weak' | 'okay' = score <= 3 ? 'bad' : score <= 6 ? 'weak' : 'okay';

  const matrix: Record<
    ImportanceTier,
    Record<'bad' | 'weak' | 'okay', 'critical' | 'high' | 'medium' | 'low' | null>
  > = {
    1: { bad: 'critical', weak: 'high', okay: 'medium' },
    2: { bad: 'high', weak: 'medium', okay: 'low' },
    3: { bad: 'medium', weak: 'low', okay: null },
  };

  return matrix[tier][scoreRange];
}

// Legacy wrapper for places that don't have a tier
function scoreSeverity(score: number): 'critical' | 'high' | 'medium' | 'low' | null {
  return tieredSeverity(score, 2); // default to tier 2
}

export const SEVERITY_ORDER: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };

export const SEVERITY_CONFIG = {
  critical: {
    emoji: '🔴',
    label: 'Critical',
    bg: 'bg-red-50',
    text: 'text-red-700',
    border: 'border-red-200',
  },
  high: {
    emoji: '🟠',
    label: 'High',
    bg: 'bg-orange-50',
    text: 'text-orange-700',
    border: 'border-orange-200',
  },
  medium: {
    emoji: '🟡',
    label: 'Medium',
    bg: 'bg-amber-50',
    text: 'text-amber-700',
    border: 'border-amber-200',
  },
  low: {
    emoji: '🔵',
    label: 'Low',
    bg: 'bg-blue-50',
    text: 'text-blue-700',
    border: 'border-blue-200',
  },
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
  const entityScore = getScore('Entity-to-Token Ratio');
  if (entityScore != null && Math.round(entityScore) < 8) {
    const sev = tieredSeverity(entityScore, CONTENT_METRIC_TIER['Entity-to-Token Ratio'] ?? 2)!;
    const entityRatio = det?.density_signals?.entityRatio;
    items.push({
      severity: sev,
      category: 'content',
      metric: 'Facts & Details',
      problem:
        entityRatio != null
          ? `Your content has few specific facts (${entityRatio.toFixed(1)}% of words are real names, numbers, or data).`
          : `Your content needs more specific facts and data.`,
      fix: "Add real names, numbers, and dates. For example, change 'many companies use this' to 'Google, Microsoft, and Amazon use this since 2023.'",
    });
  }

  // 2. Filler Words
  const fluffScore = getScore('Filler Words') ?? getScore('Fluff/Bloat Penalty');
  if (fluffScore != null && Math.round(fluffScore) < 8) {
    const sev = tieredSeverity(
      fluffScore,
      CONTENT_METRIC_TIER['Filler Words'] ?? CONTENT_METRIC_TIER['Fluff/Bloat Penalty'] ?? 2,
    )!;
    const fluffPct = det?.density_signals?.fluffPercentage;
    const fluffWords = det?.density_signals?.fluffWords as
      | { word: string; count: number }[]
      | undefined;
    const topFluff = Array.isArray(fluffWords) ? fluffWords.slice(0, 3) : [];
    let problem = 'Your content has too many filler words.';
    if (fluffPct != null && topFluff.length > 0) {
      problem = `${Math.round(fluffPct)}% of your content is filler. Most used: ${topFluff.map((f) => `'${f.word}' (${f.count}x)`).join(', ')}.`;
    } else if (fluffPct != null) {
      problem = `${Math.round(fluffPct)}% of your content is filler words.`;
    }
    items.push({
      severity: sev,
      category: 'content',
      metric: 'Filler Words',
      problem,
      fix: "Remove words like 'very', 'really', 'just', 'actually'. Replace vague phrases with specific information.",
    });
  }

  // 3. Links to Sources (Outbound Citation Density)
  const citationScore = getScore('Outbound Citation Density');
  if (citationScore != null && Math.round(citationScore) < 8) {
    const sev = tieredSeverity(
      citationScore,
      CONTENT_METRIC_TIER['Outbound Citation Density'] ?? 2,
    )!;
    const extLinks =
      det?.structural_analysis?.link_analysis?.external_links ??
      det?.factuality_signals?.body_external_links ??
      0;
    items.push({
      severity: sev,
      category: 'content',
      metric: 'Links to Sources',
      problem:
        extLinks === 0
          ? 'No links to external sources found.'
          : `Only ${extLinks} link${extLinks !== 1 ? 's' : ''} to external sources.`,
      fix: 'Add 3-5 links to trusted sources that back up your claims (studies, official docs, reports).',
    });
  }

  // 4. Topic Focus (Semantic Cohesion)
  const cohesionScore = getScore('Semantic Cohesion');
  if (cohesionScore != null && Math.round(cohesionScore) < 8) {
    const sev = tieredSeverity(cohesionScore, CONTENT_METRIC_TIER['Semantic Cohesion'] ?? 2)!;
    const headingDetails = det?.structural_signals?.heading_details as
      | { level: number; text: string; issue?: string }[]
      | undefined;
    const h1Entry = Array.isArray(headingDetails)
      ? headingDetails.find((h) => h.level === 1)
      : null;
    items.push({
      severity: sev,
      category: 'content',
      metric: 'Topic Focus',
      problem: h1Entry
        ? `Some sections don't match your page title "${h1Entry.text}".`
        : 'Parts of your content drift away from the main topic.',
      fix: 'Make sure every section relates to your main topic. Move unrelated content to a different page.',
    });
  }

  // 5. Heading Structure (DOM Heading Cleanliness)
  const headingScore = getScore('DOM Heading Cleanliness');
  if (headingScore != null && Math.round(headingScore) < 8) {
    const sev = tieredSeverity(headingScore, CONTENT_METRIC_TIER['DOM Heading Cleanliness'] ?? 2)!;
    const h1 = det?.structural_analysis?.heading_structure?.h1_count;
    const duplicateHeadings = det?.structural_signals?.duplicate_headings as string[] | undefined;
    const headingViolations = det?.structural_signals?.heading_hierarchy_violations ?? 0;
    const parts = [];
    if (h1 === 0) parts.push('No main title (H1) found');
    else if (h1 != null && h1 > 1) parts.push(`${h1} main titles found (should be 1)`);
    if (headingViolations > 0) parts.push('headings skip levels (e.g. H2 jumps to H4)');
    if (Array.isArray(duplicateHeadings) && duplicateHeadings.length > 0)
      parts.push(
        `${duplicateHeadings.length} repeated heading${duplicateHeadings.length > 1 ? 's' : ''}`,
      );
    items.push({
      severity: sev,
      category: 'content',
      metric: 'Heading Structure',
      problem:
        parts.length > 0
          ? parts.join(', ').replace(/^./, (c) => c.toUpperCase()) + '.'
          : 'Heading structure needs improvement.',
      fix: "Use one H1 for your page title. Organize sections with H2, then H3 under each H2. Don't skip levels.",
    });
  }

  // 6. Tables and Lists (Table/List Density)
  const tableListScore = getScore('Table/List Density');
  if (tableListScore != null && Math.round(tableListScore) < 8) {
    const sev = tieredSeverity(tableListScore, CONTENT_METRIC_TIER['Table/List Density'] ?? 2)!;
    const lists = det?.helpful_content_signals?.lists_count ?? 0;
    const tables = det?.helpful_content_signals?.table_count ?? 0;
    items.push({
      severity: sev,
      category: 'content',
      metric: 'Tables and Lists',
      problem:
        lists === 0 && tables === 0
          ? 'No tables or lists found. All content is in plain paragraphs.'
          : `Only ${lists} list${lists !== 1 ? 's' : ''} and ${tables} table${tables !== 1 ? 's' : ''} found.`,
      fix: 'Turn key points into bullet lists. Use tables to compare options or show data. AI picks up structured content much better.',
    });
  }

  // 7. Schema Markup (JSON-LD Schema)
  const schemaScore = getScore('JSON-LD Schema');
  if (schemaScore != null && Math.round(schemaScore) < 8) {
    const sev = tieredSeverity(schemaScore, CONTENT_METRIC_TIER['JSON-LD Schema'] ?? 2)!;
    const enhancedSchema = det?.enhanced_schema_analysis;
    const likelyType = enhancedSchema?.likelyPageType as string | undefined;
    const schemas = det?.schema_analysis?.detected_types ?? enhancedSchema?.detectedSchemas ?? [];
    const schemaNames = Array.isArray(schemas)
      ? schemas.map((s: any) => s?.type || s).filter(Boolean)
      : [];
    const hasAny = schemaNames.length > 0;
    const schemaType = likelyType || 'Article';
    items.push({
      severity: sev,
      category: 'content',
      metric: 'Schema Markup',
      problem: hasAny
        ? `Schema markup found (${schemaNames.join(', ')}) but incomplete or has errors.`
        : "No schema markup found. AI can't read your page's metadata properly.",
      fix: `Add ${schemaType} schema with: title, author name, publish date, and last update date. This helps AI understand what your page is about.`,
    });
  }

  // 9. Freshness (Metadata Freshness)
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
      problem = `Published ${daysAgo} day${daysAgo !== 1 ? 's' : ''} ago, no update date set.`;
    } else {
      problem = 'No publish or update date found on the page.';
    }
    items.push({
      severity: sev,
      category: 'content',
      metric: 'Freshness',
      problem,
      fix: "Update your content and add today's date as the last modified date. AI prefers recent content.",
    });
  }

  // 10. Content Repetition
  const contentRepScore = getScore('Content Repetition');
  if (contentRepScore != null && Math.round(contentRepScore) < 8) {
    const sev = tieredSeverity(contentRepScore, CONTENT_METRIC_TIER['Content Repetition'] ?? 3)!;
    const sr = det?.sentence_redundancy;
    const usData = det?.uniqueness_signals;
    const realUniquePct =
      usData?.totalTokens > 0 ? Math.round((usData.uniqueTokens / usData.totalTokens) * 100) : null;
    let problem: string;
    if (sr && Math.round(sr.redundantPct) > 0) {
      problem = `${Math.round(sr.redundantPct)}% of sentences say the same thing in different words.`;
    } else if (realUniquePct != null) {
      problem = `Only ${realUniquePct}% of words are unique. Too much repetition.`;
    } else {
      problem = 'Content uses repetitive language.';
    }
    items.push({
      severity: sev,
      category: 'content',
      metric: 'Content Repetition',
      problem,
      fix: 'Make each sentence add new information. Use different words instead of repeating the same ones. Remove or combine sentences that say the same thing.',
    });
  }

  // 11. AI Text Detection
  const aiTextScore = getScore('AI Text');
  if (aiTextScore != null && Math.round(aiTextScore) < 7) {
    const sev = tieredSeverity(aiTextScore, CONTENT_METRIC_TIER['AI Text'] ?? 1)!;
    const aiSignals = det?.ai_text_signals;
    const phrases = aiSignals?.topTellPhrases?.slice(0, 3) ?? [];
    let problem = 'Content shows patterns typical of AI-generated text.';
    if (phrases.length > 0) {
      problem = `AI-typical phrases detected: "${phrases.join('", "')}"`;
    }
    items.push({
      severity: sev,
      category: 'content',
      metric: 'AI Text',
      problem,
      fix: 'Rewrite in your own voice. Replace AI-typical phrases, add personal experience and unique insights, and vary your sentence structure naturally.',
    });
  }

  // ── Content Insights: Quick Wins & Top Issues ────────────────────────────
  const contentInsights = det?.content_insights?.pageSummary;
  if (contentInsights) {
    // Track which metric areas already have items for dedup
    const coveredMetrics = new Set(items.map((i) => i.metric));

    // Pattern-based dedup: map existing metrics to skip patterns
    const skipPatterns: { metric: string; patterns: RegExp }[] = [
      { metric: 'Facts & Details', patterns: /entities|facts|names|numbers/i },
      { metric: 'Filler Words', patterns: /filler|Remove or replace/i },
      { metric: 'Heading Structure', patterns: /heading/i },
      { metric: 'Tables and Lists', patterns: /table|list/i },
      { metric: 'Freshness', patterns: /dates|freshness/i },
      { metric: 'Links to Sources', patterns: /external|citations|sources/i },
      { metric: 'Content Repetition', patterns: /vocabulary|unique words|repetit/i },
      { metric: 'AI Text', patterns: /ai.generated|ai.typical|human.written|ai.text/i },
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
      | { type: string; count?: number; description: string; impact: string }[]
      | undefined;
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
          fix: '',
        });
      }
    }
  }

  // 11. Author Info
  const author = report?.contentAuthor;
  if (!author) {
    // Only flag if content score is also not perfect
    const overallLow = contentScoreData?.overall != null && contentScoreData.overall < 8;
    if (overallLow) {
      items.push({
        severity: 'low',
        category: 'content',
        metric: 'Author Info',
        problem: 'No author name found on the page.',
        fix: "Add the author's name and a short bio. AI trusts content more when it knows who wrote it.",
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

  // WAF/Firewall (exclude paywall - that has its own checklist item)
  const isWafGate =
    crawl.gate?.triggered && crawl.gate.reason && /waf|block|firewall/i.test(crawl.gate.reason);
  if (isWafGate || crawl.wafAnalysis?.status === 'Fail') {
    const blocked = crawl.wafAnalysis?.blockedUserAgents ?? [];
    items.push({
      severity: 'critical',
      category: 'crawlability',
      metric: 'Firewall',
      problem:
        blocked.length > 0
          ? `WAF is blocking: ${blocked.join(', ')}.`
          : 'Firewall is blocking AI crawlers.',
      fix: 'Whitelist AI crawler user agents in your firewall/WAF configuration.',
    });
  }

  // AI Access Rules (robots.txt)
  const blockedAgents = crawl.robotsAnalysis?.blockedGenerativeAgents ?? [];
  if (blockedAgents.length > 0) {
    items.push({
      severity: 'high',
      category: 'crawlability',
      metric: 'AI Access Rules',
      problem: `${blockedAgents.join(', ')} ${blockedAgents.length === 1 ? 'is' : 'are'} blocked in robots.txt.`,
      fix: 'Review your robots.txt and consider allowing AI crawlers access to your content.',
    });
  }

  // HTTPS
  if (crawl.httpsAnalysis?.status && crawl.httpsAnalysis.status !== 'Pass') {
    items.push({
      severity: 'critical',
      category: 'crawlability',
      metric: 'HTTPS',
      problem: crawl.httpsAnalysis.message || 'Site is not served over HTTPS.',
      fix: "Enable HTTPS with a valid SSL certificate. Most hosting providers offer free certificates via Let's Encrypt.",
    });
  }

  // Loading Speed (TTFB) - Tier 2
  if (crawl.ttfbMs != null && crawl.ttfbMs > 500) {
    const sev = crawl.ttfbMs > 2000 ? 'high' : crawl.ttfbMs > 1000 ? 'medium' : 'low';
    items.push({
      severity: sev,
      category: 'crawlability',
      metric: 'Loading Speed',
      problem: `TTFB is ${Math.round(crawl.ttfbMs).toLocaleString()}ms.${crawl.ttfbMs > 1000 ? ' For comparison, fast sites respond in under 200ms.' : ' Aim for under 500ms.'}`,
      fix: 'Optimize server response time with caching, CDN, and efficient backend processing.',
    });
  }

  // Sitemap - Tier 3
  if (crawl.sitemapAnalysis && !crawl.sitemapAnalysis.isAccessibleAndValid) {
    items.push({
      severity: 'low',
      category: 'crawlability',
      metric: 'Site Map',
      problem: 'No valid XML sitemap found.',
      fix: 'Create and submit an XML sitemap at /sitemap.xml to help crawlers discover your pages.',
    });
  }

  // AI Content Visibility (JS gap)
  const jsGap = det?.jsVisibilityGap;
  if (jsGap && jsGap.missingPercent != null && jsGap.missingPercent >= 10) {
    // Skip fix item for listing pages with small gaps - expected behavior
    const listingTypes = new Set([
      'CollectionPage',
      'CategoryPage',
      'SearchResultsPage',
      'HomePage',
      'LandingPage',
    ]);
    const jsGapPageType = jsGap.pageType || det?.enhanced_schema_analysis?.likelyPageType;
    const isListingWithSmallGap =
      jsGapPageType && listingTypes.has(jsGapPageType) && jsGap.missingPercent < 10;

    if (!isListingWithSmallGap) {
      const sev =
        jsGap.missingPercent >= 50 ? 'critical' : jsGap.missingPercent >= 30 ? 'high' : 'medium';
      const framework = jsGap.detectedFramework || det?.detectedFramework;
      items.push({
        severity: sev,
        category: 'crawlability',
        metric: 'AI Content Visibility',
        problem: `${Math.round(jsGap.missingPercent)}% of content is invisible to AI crawlers due to JavaScript rendering${framework ? ` (detected: ${framework})` : ''}.`,
        fix: 'Implement server-side rendering (SSR) or static generation so content is available without JavaScript.',
      });
    }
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
      problem: `Page is ${kb} KB${domEls ? ` with ${domEls.toLocaleString()} DOM elements` : ''}. Aim for under 100 KB${domEls ? ' and 1,500 elements' : ''}.`,
      fix: 'Reduce page size by removing unused code, optimizing images, and simplifying DOM structure.',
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
        fix: 'Review and remove restrictive meta tags if you want AI systems to index your content.',
      });
    }
  }

  // Paywall
  if (crawl.paywallDetection?.detected) {
    items.push({
      severity: 'critical',
      category: 'crawlability',
      metric: 'Paywall',
      problem: 'Paywall detected - AI crawlers cannot access gated content.',
      fix: 'Provide a meaningful content preview or use structured data to indicate paywalled content.',
    });
  }

  // Internal Links - always low at most (only 2% of crawlability score)
  if (crawl.internalLinkScore != null && crawl.internalLinkScore < 2) {
    const intLinks = det?.structural_analysis?.link_analysis?.internal_links ?? 0;
    items.push({
      severity: 'low',
      category: 'crawlability',
      metric: 'Internal Links',
      problem: `Only ${intLinks} internal link${intLinks !== 1 ? 's' : ''} found. Well-connected pages typically have 10–20+ internal links.`,
      fix: 'Add more internal links to related pages on your site. Link to relevant articles, categories, and resource pages.',
    });
  }

  // Image Descriptions - always low at most (only 3% of crawlability score)
  if (crawl.altTextScore != null && crawl.altTextScore < 8) {
    const sev: 'low' | null = crawl.altTextScore < 7 ? 'low' : null;
    if (sev) {
      const altCoverage = det?.structural_analysis?.multimedia_analysis?.alt_text_coverage;
      const imgCount = det?.structural_analysis?.multimedia_analysis?.image_count;
      const coveragePct =
        altCoverage != null ? Math.round(altCoverage <= 1 ? altCoverage * 100 : altCoverage) : null;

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
          category: 'crawlability',
          metric: 'Image Descriptions',
          problem: imgProblem,
          fix: 'Add descriptive alt text to all images so AI systems can understand your visual content.',
        });
      }
    }
  }

  return items;
}

// ── Markdown generation ───────────────────────────────────────────────────

function generateMarkdown(items: ChecklistItem[], domain: string): string {
  const grouped = groupBySeverity(items);
  const lines: string[] = [`## Fix Checklist - ${domain}`, ''];

  for (const sev of ['critical', 'high', 'medium', 'low'] as const) {
    const group = grouped[sev];
    if (!group || group.length === 0) continue;
    const cfg = SEVERITY_CONFIG[sev];
    lines.push(`### ${cfg.emoji} ${cfg.label}`);
    for (const item of group) {
      const parts = [item.problem, item.fix].filter(Boolean).join(' → ');
      lines.push(`- [ ] **${item.metric}**: ${parts}`);
    }
    lines.push('');
  }

  return lines.join('\n').trim();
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
      return new URL(report?.url || '').hostname;
    } catch {
      return report?.url || 'unknown';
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
      const ta = document.createElement('textarea');
      ta.value = md;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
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
            <p className="text-slate-500">
              No significant issues found. Your page is well-optimized for AI readiness.
            </p>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card
      id="fix-checklist"
      className="mb-10 border-0 shadow-lg shadow-slate-200/50 rounded-2xl overflow-hidden"
    >
      <CardContent className="p-8 md:p-10">
        <div className="flex items-center justify-between mb-2">
          <h3 className="text-xl font-semibold text-slate-900">Fix Checklist</h3>
          <button
            onClick={handleCopy}
            className="flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg border-2 border-slate-300 hover:border-slate-400 bg-white hover:bg-slate-50 transition-colors text-slate-700 hover:text-slate-900 shadow-sm"
          >
            {copied ? <span className="text-emerald-600">Copied!</span> : <span>Copy</span>}
          </button>
        </div>
        <p className="text-sm text-slate-500 mb-6">
          Copy this checklist and paste it to your AI coding assistant or vibe coding app to fix the
          issues automatically.
        </p>

        <div className="space-y-6">
          {(['critical', 'high', 'medium', 'low'] as const).map((sev) => {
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
                    <div key={`${sev}-${idx}`} className="flex items-start gap-2.5 py-1.5">
                      <Square className="w-3.5 h-3.5 mt-0.5 flex-shrink-0 text-slate-400" />
                      <p className="text-sm text-slate-700">
                        <span className="font-semibold text-slate-900">{item.metric}</span>
                        {item.problem ? (
                          <>
                            {' - '}
                            {item.problem}
                          </>
                        ) : null}
                        {item.fix ? (
                          <>
                            {item.problem ? ' → ' : ' - '}
                            {item.fix}
                          </>
                        ) : null}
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
