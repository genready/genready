/**
 * Metric Registry — canonical source for all metric keys, display names, categories, and weights.
 * Referenced by API response transformer and docs. Keys are stable and never change.
 */

export interface MetricDefinition {
  key: string;
  displayName: string;
  category: "content" | "crawlability";
  subcategory?: string;
  weight?: number;
  maxPoints?: number;
  deprecated?: boolean;
}

const METRICS: MetricDefinition[] = [
  // ── Content Metrics ───────────────────────────────────────────────────
  // Density
  { key: "entity_ratio", displayName: "Facts & Details", category: "content", subcategory: "Density", weight: 0.60 },
  { key: "fluff_penalty", displayName: "Filler Words", category: "content", subcategory: "Density", weight: 0.40 },
  // Factuality
  { key: "outbound_citations", displayName: "Links to Sources", category: "content", subcategory: "Factuality", weight: 0.55 },
  { key: "semantic_cohesion", displayName: "Topic Focus", category: "content", subcategory: "Factuality", weight: 0.45 },
  // Structure
  { key: "heading_cleanliness", displayName: "Heading Structure", category: "content", subcategory: "Structure", weight: 0.35 },
  { key: "table_list_density", displayName: "Tables and Lists", category: "content", subcategory: "Structure", weight: 0.30 },
  { key: "json_ld_schema", displayName: "Schema Markup", category: "content", subcategory: "Structure", weight: 0.20 },
  { key: "metadata_quality", displayName: "Meta Tags", category: "content", subcategory: "Structure", weight: 0.15 },
  // Freshness
  { key: "metadata_freshness", displayName: "Freshness", category: "content", subcategory: "Freshness", weight: 0.67 },
  { key: "temporal_density", displayName: "Recent References", category: "content", subcategory: "Freshness", weight: 0.33 },
  // Density (sub-metrics)
  { key: "sentence_density", displayName: "Detail Per Sentence", category: "content", subcategory: "Density" },
  { key: "front_loaded_density", displayName: "Key Facts First", category: "content", subcategory: "Density" },
  // Factuality (sub-metrics)
  { key: "pronoun_entity_ratio", displayName: "Clear Subjects", category: "content", subcategory: "Factuality" },
  // Uniqueness
  { key: "lexical_diversity", displayName: "Word Variety", category: "content", subcategory: "Uniqueness", weight: 1.0 },
  { key: "sentence_redundancy", displayName: "Content Repetition", category: "content", subcategory: "Uniqueness" },
  // Factuality
  { key: "author_bonus", displayName: "Author Info", category: "content", subcategory: "Factuality", weight: 0.20 },
  // Uniqueness
  { key: "tone_alignment", displayName: "Writing Style Match", category: "content", subcategory: "Uniqueness", weight: 0.25 },

  // ── Crawlability Metrics ──────────────────────────────────────────────
  { key: "https", displayName: "HTTPS Security", category: "crawlability", maxPoints: 18 },
  { key: "robots_txt", displayName: "AI Access Rules", category: "crawlability", maxPoints: 18 },
  { key: "waf_detection", displayName: "Firewall", category: "crawlability", maxPoints: 15 },
  { key: "ttfb", displayName: "Loading Speed", category: "crawlability", maxPoints: 10 },
  { key: "xml_sitemap", displayName: "Site Map", category: "crawlability", maxPoints: 10 },
  { key: "ai_meta_directives", displayName: "Meta Tags Restrictions", category: "crawlability", maxPoints: 8 },
  { key: "html_size", displayName: "Page Size", category: "crawlability", maxPoints: 7 },
  { key: "paywall", displayName: "Paywall Block", category: "crawlability", maxPoints: 5 },
  { key: "llm_txt", displayName: "LLM File", category: "crawlability", maxPoints: 4 },
  { key: "alt_text", displayName: "Image Descriptions", category: "crawlability", maxPoints: 3 },
  { key: "internal_links", displayName: "Internal Links", category: "crawlability", maxPoints: 2 },
];

const metricMap = new Map<string, MetricDefinition>(METRICS.map((m) => [m.key, m]));

/** Get a single metric definition by key. */
export function getMetric(key: string): MetricDefinition | undefined {
  return metricMap.get(key);
}

/** Get all non-deprecated metrics, optionally filtered by category. */
export function getActiveMetrics(category?: "content" | "crawlability"): MetricDefinition[] {
  return METRICS.filter(
    (m) => !m.deprecated && (!category || m.category === category)
  );
}

/** Get display name for a metric key. Returns the key itself if not found. */
export function getDisplayName(key: string): string {
  return metricMap.get(key)?.displayName ?? key;
}

/** Get all metrics (including deprecated). */
export function getAllMetrics(): MetricDefinition[] {
  return [...METRICS];
}
