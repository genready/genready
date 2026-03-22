/**
 * Converts GenReady API v1 JSON responses to human-readable markdown for AI agents.
 * Expects the API envelope format: { data: {...}, meta: {...} }
 */

function verdictIcon(verdict: string | undefined): string {
  switch (verdict?.toLowerCase()) {
    case "pass": case "good": case "optimal": return "✅";
    case "warn": case "warning": return "⚠️";
    case "fail": case "error": case "critical": return "❌";
    default: return "•";
  }
}

function extractDomain(url: string): string {
  try { return new URL(url).hostname; } catch { return url; }
}

function formatMetric(key: string, detail: any): string {
  const icon = verdictIcon(detail.verdict);
  const score = detail.score !== undefined ? ` (${Math.round(detail.score * 10) / 10})` : "";

  // Add context based on metric type
  const labels: Record<string, (d: any) => string> = {
    // Content
    entity_ratio: (d) => `Facts & Details${score}`,
    fluff_penalty: (d) => `Filler Words${score}`,
    sentence_density: (d) => `Detail Per Sentence: ${d.highPct ?? 0}% high-density${score}`,
    front_loaded_density: (d) => `Key Facts First: ${d.frontLoadedSections ?? 0}/${d.totalSections ?? 0} sections${score}`,
    outbound_citations: (d) => `Links to Sources: ${d.externalLinks ?? 0} external links${score}`,
    semantic_cohesion: (d) => `Topic Focus${score}`,
    pronoun_entity_ratio: (d) => `Clear Subjects: ${d.problematicParagraphs ?? 0} issues in ${d.totalParagraphs ?? 0} paragraphs${score}`,
    heading_cleanliness: (d) => `Heading Structure: H1×${d.h1Count ?? 0}, H2×${d.h2Count ?? 0}${score}`,
    table_list_density: (d) => `Tables and Lists${score}`,
    json_ld_schema: (d) => `Schema Markup${score}`,
    metadata_quality: (d) => `Meta Tags${score}`,
    metadata_freshness: (d) => `Freshness${d.publishedDate ? ` (published: ${d.publishedDate})` : ""}${score}`,
    temporal_density: (d) => `Recent References: ${d.temporalReferences ?? 0} found${score}`,
    lexical_diversity: (d) => `Word Variety${d.ttr ? ` (TTR: ${d.ttr})` : ""}${score}`,
    sentence_redundancy: (d) => `Content Repetition: ${d.redundantPct ?? 0}% redundant${score}`,
    author_bonus: (d) => `Author Info: ${d.hasAuthor ? d.authorName || "Present" : "Not found"}${score}`,
    tone_alignment: (d) => `Writing Style Match: ${d.dominantTone ?? "N/A"}${score}`,
    // Crawlability
    https: () => `HTTPS Security`,
    robots_txt: (d) => `AI Access Rules: ${d.aiCrawlersAllowed ? "AI crawlers allowed" : `Blocked: ${(d.blockedBots || []).join(", ")}`}`,
    xml_sitemap: (d) => `Site Map: ${d.found ? "Found" : "Not found"}${d.isAccessibleAndValid ? " & valid" : ""}`,
    waf_detection: (d) => `Firewall: ${d.wafDetected ? "WAF blocking detected" : "No blocking"}`,
    ai_meta_directives: (d) => `Meta Tags Restrictions${d.noai ? " (noai set)" : d.noindex ? " (noindex set)" : ""}`,
    ttfb: (d) => `Loading Speed: ${d.ms ?? 0}ms`,
    html_size: (d) => `Page Size: ${d.bytes ? `${Math.round(d.bytes / 1024)}KB` : "N/A"}`,
    paywall: (d) => `Paywall Block: ${d.detected ? "Detected" : "None"}`,
    llm_txt: (d) => `LLM File: ${d.isPresent ? (d.blocksLLMs ? "Blocks LLMs" : "Present") : "Not found"}`,
    alt_text: () => `Image Descriptions`,
    internal_links: () => `Internal Links`,
  };

  const formatter = labels[key];
  return formatter ? `- ${formatter(detail)} ${icon}` : `- ${key}${score} ${icon}`;
}

// Content detail keys (in display order)
const CONTENT_KEYS = [
  "entity_ratio", "fluff_penalty", "sentence_density", "front_loaded_density",
  "outbound_citations", "semantic_cohesion", "pronoun_entity_ratio",
  "heading_cleanliness", "table_list_density", "json_ld_schema", "metadata_quality",
  "metadata_freshness", "temporal_density",
  "lexical_diversity", "sentence_redundancy",
  "author_bonus", "tone_alignment",
];
const CRAWL_KEYS = [
  "https", "robots_txt", "waf_detection", "ttfb", "xml_sitemap",
  "ai_meta_directives", "html_size", "paywall", "llm_txt",
  "alt_text", "internal_links",
];

export function formatReport(apiResponse: any): string {
  // Unwrap envelope
  const report = apiResponse?.data || apiResponse;
  if (!report) return "No report data available.";

  const domain = extractDomain(report.url || "unknown");
  const scope = report.scope || "full";
  const lines: string[] = [];

  lines.push(`## AI Readiness Report: ${domain}`);
  if (scope !== "full") lines.push(`*Scope: ${scope} only*`);
  lines.push("");

  const scores = report.scores || {};
  const details = scores.details || {};

  // Overall score (full scope only)
  if (scores.overall !== undefined) {
    lines.push(`**Overall Score: ${Math.round(scores.overall)}/100**`);
    lines.push("");
  }

  // Content section
  if (scores.content !== undefined) {
    lines.push(`### Content: ${Math.round(scores.content)}/100`);
    for (const key of CONTENT_KEYS) {
      if (details[key]) lines.push(formatMetric(key, details[key]));
    }
    lines.push("");
  }

  // Crawlability section
  if (scores.crawlability !== undefined) {
    lines.push(`### Crawlability: ${Math.round(scores.crawlability)}/100`);
    for (const key of CRAWL_KEYS) {
      if (details[key]) lines.push(formatMetric(key, details[key]));
    }
    lines.push("");
  }

  // Recommendations
  const recs = report.recommendations;
  if (recs && Array.isArray(recs) && recs.length > 0) {
    lines.push("### Top Recommendations:");
    recs.slice(0, 10).forEach((rec: any, i: number) => {
      const priority = rec.priority ? `[${rec.priority}]` : "";
      lines.push(`${i + 1}. **${rec.title || ""}** ${priority}${rec.description ? ` — ${rec.description}` : ""}`);
    });
    lines.push("");
  }

  // Fallback if we got minimal data
  if (lines.length <= 3) {
    lines.push("```json");
    lines.push(JSON.stringify(report, null, 2).slice(0, 3000));
    lines.push("```");
  }

  return lines.join("\n");
}

export function formatStatus(apiResponse: any): string {
  const data = apiResponse?.data || apiResponse;
  if (!data) return "No status data available.";

  const lines: string[] = [];
  lines.push(`## Analysis Status`);
  lines.push("");
  lines.push(`**Report ID:** ${data.reportId || "unknown"}`);
  lines.push(`**Status:** ${data.status || "unknown"}`);
  if (data.scope) lines.push(`**Scope:** ${data.scope}`);
  if (data.progress !== undefined) lines.push(`**Progress:** ${Math.round(data.progress)}%`);

  // Steps
  if (data.steps && typeof data.steps === "object") {
    lines.push("");
    lines.push("### Steps:");
    for (const [step, status] of Object.entries(data.steps)) {
      const icon = status === "completed" ? "✅" : status === "in_progress" ? "⏳" : "⬜";
      const label = step.replace(/_/g, " ");
      lines.push(`- ${icon} ${label}`);
    }
  }

  return lines.join("\n");
}

export function formatAsync(apiResponse: any): string {
  const data = apiResponse?.data || apiResponse;
  const lines: string[] = [];
  lines.push("## Analysis Started");
  lines.push("");
  lines.push(`**Report ID:** ${data?.reportId || data?.id || "unknown"}`);
  lines.push(`**Scope:** ${data?.scope || "full"}`);
  lines.push(`**Status:** ${data?.status || "queued"}`);
  if (data?.estimatedSeconds) lines.push(`**Estimated time:** ~${data.estimatedSeconds}s`);
  lines.push("");
  lines.push("Use `check_status` with the report ID to monitor progress, or `get_report` to retrieve results when complete.");
  return lines.join("\n");
}
