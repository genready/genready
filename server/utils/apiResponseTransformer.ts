import {
  calculateDetailedContentScore,
  calculateTotalAIReadinessScore,
  type ContentScoreResult,
} from '@shared/scoring';
import { aiDirectivesScore, crawlabilityScoringVersionOf } from '@shared/crawlabilityScoring';
import { robotsAccessUnverified } from '@shared/siteChecks';
import type { AnalysisReport } from '@shared/schemas/reports';
import { getMetric } from '../config/metricRegistry';
import { generateFixChecklist } from '../services/fixChecklistService';
import type { ChecklistItem, Severity } from '@shared/fixChecklist';
import { projectChecklist } from '../services/findings/project';
import { scoreLlmsTxt } from '../services/crawlabilityAnalysis';
import { asMarkdownDetails } from '@shared/agentReadiness';
import { issuesFromDetails } from '@shared/aiUsagePreferences';
import { diversityPct, uniqueWordPct } from '@shared/contentRepetition';

type Scope = 'full' | 'content' | 'crawlability';

interface MetricDetail {
  key?: string;
  name?: string;
  score: number;
  verdict: string;
  [key: string]: any;
}

/** Enrich metric details with metadata from the registry.
 *  Details are already keyed by registry metric key. */
function enrichDetails(details: Record<string, MetricDetail>): Record<string, MetricDetail> {
  const enriched: Record<string, MetricDetail> = {};
  for (const [metricKey, detail] of Object.entries(details)) {
    const def = getMetric(metricKey);
    enriched[metricKey] = {
      key: metricKey,
      name: def?.displayName ?? metricKey,
      description: def?.description ?? null,
      maxScore: def?.category === 'content' ? 10 : (def?.maxPoints ?? null),
      category: def?.category ?? null,
      subcategory: def?.subcategory ?? null,
      weight: def?.weight ?? null,
      ...detail,
    };
  }
  return enriched;
}

function verdict(score: number): string {
  if (score >= 8) return 'pass';
  if (score >= 5) return 'warn';
  return 'fail';
}

function crawlabilityVerdict(status: string | undefined): string {
  if (!status) return 'warn';
  if (status === 'Pass' || status === 'Good') return 'pass';
  if (status === 'Fail' || status === 'Bad') return 'fail';
  return 'warn';
}

/** The API gave this value for every report before the AI rating was read. */
const FIXED_TONE_SCORE = 5;
const MAX_TONE_LENGTH = 60;

/** The tone of the page and how well it fits its readers, from the stored AI answer. */
function readToneAnalysis(report: any): { tone?: string; suitability?: string } {
  const result = report.aiPromptResults?.tone_analysis?.result;
  let parsed: any;
  try {
    parsed = typeof result === 'string' ? JSON.parse(result) : result;
  } catch {
    return {}; // The AI did not answer with JSON, so there is no tone to give.
  }
  const data = parsed?.audience_tone_analysis ?? parsed;
  // Older prompts gave a list of tones.
  const tone = data?.detected_tone || data?.detected_tones?.[0];
  const rating = /^\s*(excellent|good|fair|poor)\b/i.exec(
    String(data?.suitability_assessment ?? ''),
  );
  return {
    tone: typeof tone === 'string' ? tone.trim().slice(0, MAX_TONE_LENGTH) || undefined : undefined,
    suitability: rating?.[1].toLowerCase(),
  };
}

/**
 * Extract content-related metric details from a report.
 */
function transformContentDetails(
  report: any,
  contentScore: ContentScoreResult,
): Record<string, MetricDetail> {
  const details: Record<string, MetricDetail> = {};
  const det = report.deterministicData as any;
  const hcs = det?.helpful_content_signals;
  const ss = det?.structural_signals;
  const us = det?.uniqueness_signals;

  // Facts & Details (entity ratio)
  const wordCount = hcs?.word_count || 0;
  const entityRatio = contentScore.breakdown?.['Entity-to-Token Ratio'] ?? 5;
  details.entity_ratio = {
    score: entityRatio,
    wordCount,
    verdict: verdict(entityRatio),
  };

  // Unnecessary Words (fluff penalty). Left out when the score left it out,
  // as on a page in another language: it used to show a made-up 5.
  const fluffScore = contentScore.breakdown?.['Filler Words'];
  if (fluffScore !== undefined) {
    details.fluff_penalty = {
      score: fluffScore,
      verdict: verdict(fluffScore),
    };
  }

  // Links to Sources (outbound citation density)
  const citationScore = contentScore.breakdown?.['Outbound Citation Density'] ?? 5;
  const extLinks = det?.structural_analysis?.link_analysis?.external_links || 0;
  details.outbound_citations = {
    score: citationScore,
    externalLinks: extLinks,
    verdict: verdict(citationScore),
  };

  // Topic Focus (semantic cohesion)
  const cohesionScore = contentScore.breakdown?.['Semantic Cohesion'] ?? 5;
  details.semantic_cohesion = {
    score: cohesionScore,
    verdict: verdict(cohesionScore),
  };

  // Author Info
  const authorInfoScore = contentScore.breakdown?.['Author Info'];
  if (authorInfoScore !== undefined) {
    const auth = det?.authoritativeness_signals;
    details.author_bonus = {
      score: authorInfoScore,
      hasAuthor: !!(report as any).contentAuthor,
      authorName: (report as any).contentAuthor || null,
      hasBio: auth?.author_bio_present ?? false,
      hasContact: auth?.contact_info_present ?? false,
      socialLinks: auth?.social_media_links ?? 0,
      verdict: verdict(authorInfoScore),
    };
  }

  // Heading Structure
  const headingScore = contentScore.breakdown?.['DOM Heading Cleanliness'] ?? 5;
  const hs = det?.structural_analysis?.heading_structure;
  details.heading_cleanliness = {
    score: headingScore,
    h1Count: hs?.h1_count || 0,
    h2Count: hs?.h2_count || 0,
    verdict: verdict(headingScore),
  };

  // Tables and Lists
  const tableListScore = contentScore.breakdown?.['Table/List Density'] ?? 5;
  details.table_list_density = {
    score: tableListScore,
    verdict: verdict(tableListScore),
  };

  // Schema Markup (JSON-LD)
  const jsonLdScore = contentScore.breakdown?.['JSON-LD Schema'] ?? 1;
  details.json_ld_schema = {
    score: jsonLdScore,
    verdict: verdict(jsonLdScore),
  };

  // Freshness (metadata freshness)
  const freshnessScore = contentScore.breakdown?.['Metadata Freshness'];
  if (freshnessScore !== undefined) {
    details.metadata_freshness = {
      score: freshnessScore,
      publishedDate: (report as any).contentPublishedDate || null,
      lastUpdated: (report as any).contentLastUpdatedDate || null,
      verdict: verdict(freshnessScore),
    };
  }

  // Content Repetition (vocabulary diversity, penalized by duplicate sentences)
  const contentRepetitionScore = contentScore.breakdown?.['Content Repetition'];
  if (contentRepetitionScore !== undefined) {
    const dup = det?.duplicate_signals || det?.sentence_redundancy;
    const usOrig = det?.uniqueness_signals;
    const varied = diversityPct(usOrig);
    const repetitionDetail = {
      score: contentRepetitionScore,
      /** Share of wording that is varied — MATTR where available, else unique-word share. */
      variedWordingPct: varied == null ? null : Math.round(varied * 10) / 10,
      /** Share of sentences that restate another sentence on the page. */
      duplicateSentencePct: dup?.duplicatePct ?? dup?.redundantPct ?? 0,
      uniqueWordPct: (() => {
        const pct = uniqueWordPct(usOrig);
        return pct == null ? null : Math.round(pct);
      })(),
      uniqueTokens: usOrig?.uniqueTokens ?? null,
      totalTokens: usOrig?.totalTokens ?? null,
      verdict: verdict(contentRepetitionScore),
    };
    details.content_repetition = repetitionDetail;
  }

  // AI Text Detection
  const aiTextScore = contentScore.breakdown?.['AI Text'];
  if (aiTextScore !== undefined) {
    const ats = det?.ai_text_signals;
    details.ai_text = {
      score: aiTextScore,
      verdict: ats?.verdict ?? verdict(aiTextScore),
      confidence: ats?.confidence ?? 'low',
      aiFingerprint: ats?.aiFingerprint ?? 0,
      triggeredFamilies: ats?.triggeredFamilies ?? 0,
      topTellPhrases: ats?.topTellPhrases?.slice(0, 10) ?? [],
      topTellWords: ats?.topTellWords?.slice(0, 10) ?? [],
    };
  }

  // Writing Style Match. The AI gives a tone and a rating in words, and no
  // number, so the score stays the fixed value that this field always had.
  const { tone, suitability } = readToneAnalysis(report);
  details.tone_alignment = {
    score: FIXED_TONE_SCORE,
    dominantTone: tone ?? 'informational',
    ...(suitability ? { suitability } : {}),
    verdict: verdict(FIXED_TONE_SCORE),
  };

  return details;
}

/**
 * Extract crawlability-related metric details from a report.
 * Keys match the metric registry keys.
 */
function transformCrawlabilityDetails(report: any): Record<string, MetricDetail> {
  const details: Record<string, MetricDetail> = {};
  const ca = (report.deterministicData as any)?.crawlability_analysis;
  if (!ca) return details;

  // HTTPS Security (18 pts)
  details.https = {
    score: ca.httpsAnalysis?.status === 'Pass' ? 18 : 0,
    verdict: crawlabilityVerdict(ca.httpsAnalysis?.status),
  };

  // AI Access Rules (robots.txt, 18 pts)
  details.robots_txt = {
    score: ca.robotsAnalysis?.status === 'Pass' ? 18 : ca.robotsAnalysis?.status === 'Warn' ? 6 : 0,
    aiCrawlersAllowed: !(ca.robotsAnalysis?.blockedGenerativeAgents?.length > 0),
    blockedBots: ca.robotsAnalysis?.blockedGenerativeAgents || [],
    // Only when there is no answer: aiCrawlersAllowed is then true for "not known".
    ...(robotsAccessUnverified(ca.robotsAnalysis) ? { accessUnverified: true } : {}),
    verdict: crawlabilityVerdict(ca.robotsAnalysis?.status),
  };

  // Firewall (WAF, 15 pts)
  details.waf_detection = {
    score: ca.wafAnalysis?.status === 'Pass' ? 15 : ca.wafAnalysis?.status === 'Warn' ? 7 : 0,
    wafDetected: ca.wafAnalysis?.status === 'Fail',
    verdict: crawlabilityVerdict(ca.wafAnalysis?.status),
  };

  // Loading Speed (TTFB, 10 pts)
  const ttfb = ca.ttfbMs ?? 0;
  let ttfbScore = 0;
  if (ttfb === 0) ttfbScore = 5;
  else if (ttfb > 0 && ttfb < 500) ttfbScore = 10;
  else if (ttfb >= 500 && ttfb < 1000) ttfbScore = 7;
  else if (ttfb >= 1000 && ttfb < 1500) ttfbScore = 4;
  details.ttfb = {
    score: ttfbScore,
    ms: ttfb,
    verdict: ttfbScore >= 7 ? 'pass' : ttfbScore >= 4 ? 'warn' : 'fail',
  };

  // Site Map (XML sitemap, 10 pts)
  details.xml_sitemap = {
    score: ca.sitemapAnalysis?.status === 'Pass' ? 10 : ca.sitemapAnalysis?.sitemapUrl ? 3 : 0,
    found: !!ca.sitemapAnalysis?.sitemapUrl,
    isAccessibleAndValid: ca.sitemapAnalysis?.isAccessibleAndValid ?? false,
    verdict: crawlabilityVerdict(ca.sitemapAnalysis?.status),
  };

  // Meta Tags Restrictions (AI meta directives, 8 pts)
  const aiDir = ca.aiDirectives;
  const noai = aiDir?.noai ?? false;
  const noindex = aiDir?.noindex ?? false;
  const noimageai = aiDir?.noimageai ?? false;
  const aiDirScore = aiDirectivesScore(aiDir ?? {}, crawlabilityScoringVersionOf(ca));
  details.ai_meta_directives = {
    score: aiDirScore,
    noai,
    noindex,
    noimageai,
    verdict: aiDirScore === 0 ? 'fail' : aiDirScore === 4 ? 'warn' : 'pass',
  };

  // Page Size (HTML payload, 7 pts)
  const htmlBytes = ca.htmlSizeAnalysis?.bytes ?? 0;
  details.html_size = {
    score:
      ca.htmlSizeAnalysis?.status === 'Pass' ? 7 : ca.htmlSizeAnalysis?.status === 'Warn' ? 4 : 0,
    bytes: htmlBytes,
    verdict: crawlabilityVerdict(ca.htmlSizeAnalysis?.status),
  };

  // Paywall Block (5 pts)
  details.paywall = {
    score: ca.paywallDetection?.status === 'Pass' ? 5 : 0,
    detected: ca.paywallDetection?.detected ?? false,
    verdict: ca.paywallDetection?.detected ? 'fail' : 'pass',
  };

  // LLM File (llms.txt, 4 pts) — graded on llms.txt v2 spec conformance.
  // Uses the same helper as the internal score so the two cannot drift.
  details.llm_txt = {
    score: ca.llmTxtAnalysis ? scoreLlmsTxt(ca.llmTxtAnalysis) : 0,
    isPresent: ca.llmTxtAnalysis?.isPresent ?? false,
    blocksLLMs: ca.llmTxtAnalysis?.blocksLLMs ?? false,
    conformance: ca.llmTxtAnalysis?.conformance ?? null,
    // Only when there is no answer: isPresent is then false for "not known".
    ...(ca.llmTxtAnalysis?.checked === false ? { accessUnverified: true } : {}),
    verdict: crawlabilityVerdict(ca.llmTxtAnalysis?.status),
  };

  // Image Descriptions (alt text, 0-3 pts)
  details.alt_text = {
    score: ca.altTextScore ?? 0,
    verdict: (ca.altTextScore ?? 0) >= 2 ? 'pass' : (ca.altTextScore ?? 0) >= 1 ? 'warn' : 'fail',
  };

  // Internal Links (0-2 pts)
  details.internal_links = {
    score: ca.internalLinkScore ?? 0,
    verdict: (ca.internalLinkScore ?? 0) >= 2 ? 'pass' : 'warn',
  };

  return details;
}

/** Map AgentReadinessReport camelCase fields to metric registry keys. */
const AGENT_FIELD_TO_KEY: Record<string, string> = {
  mcpServerCard: 'mcp_server_card',
  a2aAgentCard: 'a2a_agent_card',
  webmcp: 'webmcp',
  nlweb: 'nlweb',
  markdownNegotiation: 'markdown_negotiation',
  agentSkillsIndex: 'agent_skills_index',
  ucp: 'ucp',
  x402: 'x402',
  aiUsagePreferences: 'ai_usage_preferences',
};

/**
 * Transform the bonus-only agent readiness block for API responses.
 * Returns null when the report predates the feature.
 */
function transformAgentReadiness(report: any): any | null {
  const ar = (report.deterministicData as any)?.agent_readiness_analysis;
  if (!ar) return null;
  const standards: Record<string, any> = {};
  for (const [field, key] of Object.entries(AGENT_FIELD_TO_KEY)) {
    const result = ar[field];
    if (!result) continue;
    standards[key] = {
      key,
      name: getMetric(key)?.displayName ?? key,
      status: result.status,
      message: result.message,
    };
    if (field === 'markdownNegotiation') {
      const d = asMarkdownDetails(result.details);
      if (d) {
        standards[key].details = {
          source: d.source,
          reason: d.reason,
          warnings: d.warnings,
          savingsPct: d.savingsPct,
          alternateUrl: d.alternateUrl,
        };
      }
    }
    if (field === 'aiUsagePreferences') {
      standards[key].details = {
        issues: issuesFromDetails(result.details).map(({ code, severity, line }) => ({
          code,
          severity,
          line,
        })),
      };
    }
  }
  return {
    detectedCount: ar.detectedCount ?? 0,
    bonusPoints: ar.bonusPoints ?? 0,
    standards,
  };
}

const SEVERITY_RANK: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3 };
const PRIORITY: Record<Severity, 'high' | 'medium' | 'low'> = {
  critical: 'high',
  high: 'high',
  medium: 'medium',
  low: 'low',
};

/**
 * The ten most severe items of the report's own fix checklist, as
 * recommendations. They used to be read from an LLM field the pipeline
 * stopped writing, so every paid report returned an empty list.
 */
export function recommendationsFromChecklist(checklist: ChecklistItem[]) {
  return [...checklist]
    .sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity])
    .slice(0, 10)
    .map((item) => ({
      priority: PRIORITY[item.severity],
      category: item.category,
      title: item.metric,
      description: item.fix,
    }));
}

/**
 * Transform an internal report to the clean API format.
 */
export function transformReportForApi(report: AnalysisReport, scope: Scope = 'full') {
  const contentScore = calculateDetailedContentScore(report);
  const ca = (report.deterministicData as any)?.crawlability_analysis;
  // Rounded like the content score, so a scoped crawlability report does not
  // return 86.95 where the full report rounds.
  const crawlabilityScore = Math.round(ca?.overallScore ?? 0);
  const contentScorePercent = Math.round(contentScore.overall * 10);
  const overallScore = calculateTotalAIReadinessScore(report);
  const crawlabilityReport = ca ?? null;
  const checklist = generateFixChecklist(report, contentScore, crawlabilityReport, scope);

  const result: any = {
    reportId: report.id,
    url: report.url,
    scope,
    status: report.status === 'complete' ? 'completed' : report.status,
    createdAt: report.createdAt?.toISOString(),
    completedAt: report.status === 'complete' ? report.updatedAt?.toISOString() : undefined,
    scores: {},
    recommendations: recommendationsFromChecklist(checklist),
    fixChecklist: checklist,
    // The same findings, keyed by rule id and carrying a fingerprint that
    // survives re-scans, so an agent can track one problem across runs.
    findings: projectChecklist(checklist, { url: report.url, scope }),
  };

  if (scope === 'full') {
    result.scores = {
      overall: overallScore,
      content: contentScorePercent,
      crawlability: crawlabilityScore,
      details: enrichDetails({
        ...transformContentDetails(report, contentScore),
        ...transformCrawlabilityDetails(report),
      }),
    };
    const agentReadiness = transformAgentReadiness(report);
    if (agentReadiness) {
      result.scores.agentReadiness = agentReadiness;
    }
  } else if (scope === 'content') {
    result.scores = {
      content: contentScorePercent,
      details: enrichDetails(transformContentDetails(report, contentScore)),
    };
  } else if (scope === 'crawlability') {
    result.scores = {
      crawlability: crawlabilityScore,
      details: enrichDetails(transformCrawlabilityDetails(report)),
    };
  }

  return result;
}

/**
 * Transform a report to summary format (for list endpoint).
 */
export function transformReportSummary(report: any) {
  const scores = report.finalScores as any;
  return {
    reportId: report.id,
    url: report.url,
    status: report.status === 'complete' ? 'completed' : report.status,
    scores: scores
      ? {
          overall: scores.overall ?? null,
          content: scores.content_score ?? scores.content ?? null,
          crawlability: scores.crawlability_score ?? scores.crawlability ?? null,
        }
      : null,
    createdAt: report.createdAt?.toISOString?.() || report.createdAt,
  };
}
