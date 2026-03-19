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
    wordCount: (d) => `Word count: ${d.value?.toLocaleString() ?? "N/A"}${score}`,
    statistics: (d) => `Statistics: ${d.count ?? 0} found${score}`,
    expertQuotes: (d) => `Expert quotes: ${d.count ?? 0} detected${score}`,
    headingStructure: (d) => `Heading structure: H1×${d.h1Count ?? 0}, H2×${d.h2Count ?? 0}${score}`,
    contentFreshness: (d) => `Content freshness${score}`,
    readability: (d) => `Readability${d.gradeLevel ? ` (grade ${d.gradeLevel})` : ""}${score}`,
    tone: (d) => `Tone: ${d.dominant ?? "N/A"}${score}`,
    lexicalDiversity: (d) => `Lexical diversity${d.ttr ? ` (TTR: ${d.ttr})` : ""}${score}`,
    fluffPenalty: (d) => `Fluff/bloat penalty${score}`,
    tableListDensity: (d) => `Table/list density${score}`,
    https: () => `HTTPS`,
    robotsTxt: (d) => `Robots.txt: ${d.aiCrawlersAllowed ? "AI crawlers allowed" : `Blocked: ${(d.blockedBots || []).join(", ")}`}`,
    sitemap: (d) => `Sitemap: ${d.found ? "Found" : "Not found"}${d.isAccessibleAndValid ? " & valid" : ""}`,
    schemaOrg: (d) => `Schema.org: ${(d.types || []).join(", ") || "None"}`,
    wafDetection: (d) => `WAF/Bot blocking: ${d.wafDetected ? "Detected" : "None detected"}`,
    metaDirectives: (d) => `AI meta directives${d.noai ? " (noai set)" : d.noindex ? " (noindex set)" : ""}`,
    jsRendering: (d) => `JS rendering: ${d.ssrDetected ? "SSR detected" : "Client-side only"}`,
    ttfb: (d) => `TTFB: ${d.ms ?? 0}ms`,
    htmlSize: (d) => `HTML size: ${d.bytes ? `${Math.round(d.bytes / 1024)}KB` : "N/A"}`,
    botAccess: (d) => `Bot access${d.wafDetected ? " (WAF detected)" : ""}`,
    paywall: (d) => `Paywall: ${d.detected ? "Detected" : "None"}`,
    llmTxt: (d) => `llm.txt: ${d.isPresent ? (d.blocksLLMs ? "Blocks LLMs" : "Present") : "Not found"}`,
    altText: () => `Alt text coverage`,
    internalLinks: () => `Internal links`,
  };

  const formatter = labels[key];
  return formatter ? `- ${formatter(detail)} ${icon}` : `- ${key}${score} ${icon}`;
}

// Content detail keys (in display order)
const CONTENT_KEYS = ["wordCount", "statistics", "expertQuotes", "headingStructure", "contentFreshness", "readability", "tone", "lexicalDiversity", "fluffPenalty", "tableListDensity"];
const CRAWL_KEYS = ["https", "robotsTxt", "sitemap", "schemaOrg", "wafDetection", "metaDirectives", "ttfb", "htmlSize", "paywall", "llmTxt", "altText", "internalLinks", "jsRendering", "botAccess"];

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
