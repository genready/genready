/**
 * Metric Registry — canonical source for all metric keys, display names, categories, and weights.
 * Referenced by API response transformer and docs. Keys are stable and never change.
 */

import { MD_CHECK_NAME, MD_REGISTRY_DESCRIPTION } from '@shared/content/markdownForAgents';

export interface MetricDefinition {
  key: string;
  displayName: string;
  description: string;
  category: 'content' | 'crawlability' | 'agent_readiness';
  subcategory?: string;
  weight?: number;
  maxPoints?: number;
  deprecated?: boolean;
}

const METRICS: MetricDefinition[] = [
  // ── Content Metrics ───────────────────────────────────────────────────
  // Density
  {
    key: 'entity_ratio',
    displayName: 'Facts & Details',
    description:
      'Measures the ratio of named entities (people, companies, numbers, dates) to total words. Higher density means more citable facts for AI search engines.',
    category: 'content',
    subcategory: 'Density',
    weight: 0.6,
  },
  {
    key: 'fluff_penalty',
    displayName: 'Filler Words',
    description:
      'Detects filler words and vague phrases that dilute content value. Lower filler percentage signals concise, information-dense writing that AI systems prefer to cite.',
    category: 'content',
    subcategory: 'Density',
    weight: 0.4,
  },
  // Factuality
  {
    key: 'outbound_citations',
    displayName: 'Links to Sources',
    description:
      'Counts outbound links to external authoritative sources. Pages that cite evidence are more likely to be referenced by AI as trustworthy and well-researched.',
    category: 'content',
    subcategory: 'Factuality',
    weight: 0.55,
  },
  {
    key: 'semantic_cohesion',
    displayName: 'Topic Focus',
    description:
      'Evaluates how tightly the content stays on topic across all sections. High cohesion helps AI systems understand and accurately summarize your page.',
    category: 'content',
    subcategory: 'Factuality',
    weight: 0.45,
  },
  // Structure
  {
    key: 'heading_cleanliness',
    displayName: 'Heading Structure',
    description:
      'Checks heading hierarchy (H1→H2→H3) for proper nesting and uniqueness. Clean structure helps AI parse content sections and extract key points.',
    category: 'content',
    subcategory: 'Structure',
    weight: 0.4,
  },
  {
    key: 'table_list_density',
    displayName: 'Tables and Lists',
    description:
      'Measures the presence of structured elements like bullet lists and tables. These formats are easier for AI to parse and more likely to appear in featured answers.',
    category: 'content',
    subcategory: 'Structure',
    weight: 0.35,
  },
  {
    key: 'json_ld_schema',
    displayName: 'Schema Markup',
    description:
      'Checks for JSON-LD structured data (Article, WebPage, etc.). Schema markup gives AI systems explicit metadata about content type, author, and dates.',
    category: 'content',
    subcategory: 'Structure',
    weight: 0.25,
  },
  // Freshness
  {
    key: 'metadata_freshness',
    displayName: 'Freshness',
    description:
      'Evaluates how recently the page was published or updated based on metadata dates. AI systems strongly prefer recent content and may skip outdated pages.',
    category: 'content',
    subcategory: 'Freshness',
    weight: 1.0,
  },
  // Content Repetition
  {
    key: 'content_repetition',
    displayName: 'Content Repetition',
    description:
      'Measures how much varied wording the page brings, using a moving-average type-token ratio over rolling 100-word windows, then penalizes sentences repeated near-verbatim elsewhere on the page. AI systems deprioritize repetitive or templated content.',
    category: 'content',
    subcategory: 'Originality',
    weight: 0.5,
  },
  // AI Text Detection
  {
    key: 'ai_text',
    displayName: 'AI Text',
    description:
      'Counts writing patterns common in AI-generated text: stock phrases, overused vocabulary, uniform structure and punctuation habits. It measures style, not who wrote the text.',
    category: 'content',
    subcategory: 'Originality',
    weight: 0.5,
  },
  // Deprecated (absorbed into Content Repetition)
  {
    key: 'lexical_diversity',
    displayName: 'Word Variety',
    description: 'Deprecated — now part of Content Repetition score.',
    category: 'content',
    subcategory: 'Content Repetition',
    deprecated: true,
  },
  {
    key: 'sentence_redundancy',
    displayName: 'Sentence Redundancy',
    description: 'Deprecated — now part of Content Repetition score.',
    category: 'content',
    subcategory: 'Content Repetition',
    deprecated: true,
  },
  // Modifiers
  {
    key: 'author_bonus',
    displayName: 'Author Info',
    description:
      'Detects author name, bio, contact info, and social links. Attributed content signals expertise and trustworthiness to AI ranking systems.',
    category: 'content',
    subcategory: 'Factuality',
    weight: 0.2,
  },
  {
    key: 'tone_alignment',
    displayName: 'Writing Style Match',
    description:
      'Analyzes whether the writing tone matches the content type (e.g., informational for guides, professional for business pages). Consistent tone improves AI comprehension.',
    category: 'content',
    subcategory: 'Content Repetition',
    weight: 0.25,
  },

  // ── Crawlability Metrics ──────────────────────────────────────────────
  {
    key: 'https',
    displayName: 'HTTPS Security',
    description:
      'Verifies the site is served over HTTPS with a valid certificate. AI crawlers require secure connections and will skip insecure pages.',
    category: 'crawlability',
    maxPoints: 18,
  },
  {
    key: 'robots_txt',
    displayName: 'AI Access Rules',
    description:
      'Checks robots.txt for rules that block the bots of AI search and assistants, like OAI-SearchBot and PerplexityBot. A page that these bots cannot read cannot be cited.',
    category: 'crawlability',
    maxPoints: 18,
  },
  {
    key: 'waf_detection',
    displayName: 'Firewall',
    description:
      'Detects if a Web Application Firewall (WAF) is blocking AI crawler user agents. Even if robots.txt allows access, a WAF can silently block crawlers.',
    category: 'crawlability',
    maxPoints: 15,
  },
  {
    key: 'ttfb',
    displayName: 'Loading Speed',
    description:
      'Measures Time to First Byte (TTFB) — how fast the server responds. Slow responses cause AI crawlers to timeout or deprioritize your pages.',
    category: 'crawlability',
    maxPoints: 10,
  },
  {
    key: 'xml_sitemap',
    displayName: 'Site Map',
    description:
      'Checks for a valid, accessible XML sitemap. Sitemaps help AI crawlers discover and prioritize your pages for indexing.',
    category: 'crawlability',
    maxPoints: 10,
  },
  {
    key: 'ai_meta_directives',
    displayName: 'Meta Tags',
    description:
      'Scans for meta tags like noai, noindex, and noimageai that restrict AI access. These directives tell AI systems not to use your content.',
    category: 'crawlability',
    maxPoints: 8,
  },
  {
    key: 'html_size',
    displayName: 'Page Size',
    description:
      'Evaluates the HTML payload size and DOM complexity. Oversized pages are harder for AI crawlers to process and may be partially indexed.',
    category: 'crawlability',
    maxPoints: 7,
  },
  {
    key: 'paywall',
    displayName: 'Paywall Block',
    description:
      'Detects if content is behind a paywall or login gate. AI crawlers cannot access gated content and will skip paywalled pages entirely.',
    category: 'crawlability',
    maxPoints: 5,
  },
  {
    key: 'llm_txt',
    displayName: 'LLM File',
    description:
      'Checks your llms.txt against the spec at llmstxt.org: an H1 site name, a blockquote summary, and H2 sections listing key pages as annotated markdown links. Graded, not pass/fail - a file agents cannot parse scores near zero, and links pointing at markdown versions of your pages score highest.',
    category: 'crawlability',
    maxPoints: 4,
  },
  {
    key: 'alt_text',
    displayName: 'Image Descriptions',
    description:
      'Measures alt text coverage across images. Descriptive alt text helps AI systems understand visual content and improves multimodal indexing.',
    category: 'crawlability',
    maxPoints: 3,
  },
  {
    key: 'internal_links',
    displayName: 'Internal Links',
    description:
      'Counts internal links that help AI crawlers discover related pages on your site. Well-connected pages are more likely to be fully indexed.',
    category: 'crawlability',
    maxPoints: 2,
  },

  // ── Agent Readiness Metrics (bonus-only; no weight/maxPoints) ────────
  {
    key: 'mcp_server_card',
    displayName: 'MCP Server Card',
    description:
      'Checks for an MCP server card at /.well-known/mcp/server-card.json (or mcp.json). A server card lets AI clients like Claude auto-discover and connect to your MCP server. Bonus-only: adds +1 to your total score when detected, never subtracts.',
    category: 'agent_readiness',
  },
  {
    key: 'a2a_agent_card',
    displayName: 'A2A Agent Card',
    description:
      'Checks for an Agent2Agent (A2A) card at /.well-known/agent-card.json. The card tells autonomous agents what your agent can do and how to talk to it. Bonus-only: adds +1 to your total score when detected, never subtracts.',
    category: 'agent_readiness',
  },
  {
    key: 'webmcp',
    displayName: 'webMCP',
    description:
      'Detects webMCP tool declarations in your page — script-level integrations that let browser-based AI agents call functions on your site directly. Bonus-only: adds +1 to your total score when detected, never subtracts.',
    category: 'agent_readiness',
  },
  {
    key: 'nlweb',
    displayName: 'NLWeb',
    description:
      'Probes for an NLWeb /ask endpoint that answers natural-language questions about your site with schema.org-shaped results. Bonus-only: adds +1 to your total score when detected, never subtracts.',
    category: 'agent_readiness',
  },
  {
    key: 'markdown_negotiation',
    displayName: MD_CHECK_NAME,
    description: MD_REGISTRY_DESCRIPTION,
    category: 'agent_readiness',
  },
  {
    key: 'agent_skills_index',
    displayName: 'Agent Skills',
    description:
      'Checks for an Agent Skills index at /.well-known/skills/index.json — packaged instructions AI agents can load to work with your site or product. Bonus-only: adds +1 to your total score when detected, never subtracts.',
    category: 'agent_readiness',
  },
  {
    key: 'ucp',
    displayName: 'UCP Commerce',
    description:
      'Checks for a Universal Commerce Protocol manifest at /.well-known/ucp. UCP tells AI shopping agents what you sell and how to transact with your store. Bonus-only: adds +1 to your total score when detected, never subtracts.',
    category: 'agent_readiness',
  },
  {
    key: 'x402',
    displayName: 'x402 Payments',
    description:
      'Checks for an x402 discovery manifest at /.well-known/x402.json, which advertises pay-per-use resources AI agents can purchase via HTTP 402 micropayments. Bonus-only: adds +1 to your total score when detected, never subtracts.',
    category: 'agent_readiness',
  },
  {
    key: 'ai_usage_preferences',
    displayName: 'AI Usage Preferences',
    description:
      'Reads the Content-Signal (and IETF Content-Usage) lines in robots.txt that say whether AI systems may use your content for search, AI answers and training. Informational: does not change your score.',
    category: 'agent_readiness',
  },
];

const metricMap = new Map<string, MetricDefinition>(METRICS.map((m) => [m.key, m]));

/** Get a single metric definition by key. */
export function getMetric(key: string): MetricDefinition | undefined {
  return metricMap.get(key);
}

/** Get all non-deprecated metrics, optionally filtered by category. */
export function getActiveMetrics(
  category?: 'content' | 'crawlability' | 'agent_readiness',
): MetricDefinition[] {
  return METRICS.filter((m) => !m.deprecated && (!category || m.category === category));
}

/** Get display name for a metric key. Returns the key itself if not found. */
export function getDisplayName(key: string): string {
  return metricMap.get(key)?.displayName ?? key;
}

/** Get all metrics (including deprecated). */
export function getAllMetrics(): MetricDefinition[] {
  return [...METRICS];
}
