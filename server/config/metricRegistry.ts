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
  /** Share of the subcategory score, the same number as in shared/scoring.ts. Modifiers have none. */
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
      'Counts names, numbers and dates and compares them with the number of words. An AI answer needs something concrete to quote. In one research paper (GEO, 2023), adding statistics raised the visibility in AI answers. The share that we ask for is our own choice.',
    category: 'content',
    subcategory: 'Density',
    weight: 0.55,
  },
  {
    key: 'fluff_penalty',
    displayName: 'Filler Words',
    description:
      'Counts words that add nothing, like "very" and "in order to". Shorter sentences are easier to read and to quote. This is a writing rule, not a known ranking factor.',
    category: 'content',
    subcategory: 'Density',
    weight: 0.45,
  },
  // Factuality
  {
    key: 'outbound_citations',
    displayName: 'Links to Sources',
    description:
      'Counts links to other sites. A link to the source lets a reader check your claim. In one research paper (GEO, 2023), pages with added sources were used more in AI answers.',
    category: 'content',
    subcategory: 'Factuality',
    weight: 0.5,
  },
  {
    key: 'semantic_cohesion',
    displayName: 'Topic Focus',
    description:
      'Compares the title with the text of the page. If they do not match, a reader does not get what the title says. This is our own measure. We know of no AI search engine that publishes one.',
    category: 'content',
    subcategory: 'Factuality',
    weight: 0.5,
  },
  // Structure
  {
    key: 'heading_cleanliness',
    displayName: 'Heading Structure',
    description:
      'Checks that the headings follow an order (H1, H2, H3) and that none repeats. Clear headings help people, screen readers and tools that cut a page into parts. Google says that the order does not matter for its ranking.',
    category: 'content',
    subcategory: 'Structure',
    weight: 0.4,
  },
  {
    key: 'table_list_density',
    displayName: 'Tables and Lists',
    description:
      'Measures how much of the content is in lists and tables. They make steps and comparisons easy to find, for people and for software. We found no proof that a table alone brings more citations.',
    category: 'content',
    subcategory: 'Structure',
    weight: 0.35,
  },
  {
    key: 'json_ld_schema',
    displayName: 'Schema Markup',
    description:
      'Checks for JSON-LD structured data (Article, WebPage, etc.). It states facts such as author and date in a form for machines. Google uses it for rich results. In a 2026 study by Ahrefs, pages that added it did not get more AI citations.',
    category: 'content',
    subcategory: 'Structure',
    weight: 0.25,
  },
  // Freshness
  {
    key: 'metadata_freshness',
    displayName: 'Freshness',
    description:
      'Checks the date of the page. A study by Ahrefs (2025) found that AI assistants cite somewhat newer pages than Google does. The average cited page was still almost 3 years old. The date matters most for topics that change.',
    category: 'content',
    subcategory: 'Freshness',
    weight: 1.0,
  },
  // Content Repetition
  {
    key: 'content_repetition',
    displayName: 'Content Repetition',
    description:
      'Counts how often the page repeats the same words (a moving-average type-token ratio over windows of 100 words) and the same sentences. A repeated paragraph gives a reader and an AI nothing new to quote.',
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
      'Looks for an author name, a bio, contact details and social links. A real name gives a reader a reason to trust the page. We know of no AI company that says how it uses an author name. It adds up to 0.5 of 10 points to the content score.',
    category: 'content',
    subcategory: 'Factuality',
  },
  {
    key: 'tone_alignment',
    displayName: 'Writing Style Match',
    description:
      'An AI model reads the text and says if the tone fits the type of page. It is an opinion and moves the content score by 1% at most.',
    category: 'content',
    subcategory: 'Content Repetition',
  },

  // ── Crawlability Metrics ──────────────────────────────────────────────
  {
    key: 'https',
    displayName: 'HTTPS Security',
    description:
      'Checks that the page is served over HTTPS. HTTPS protects your visitors, and Google uses it as a small ranking signal. We know of no AI company that says its bots skip HTTP pages.',
    category: 'crawlability',
    maxPoints: 18,
  },
  {
    key: 'robots_txt',
    displayName: 'AI Access Rules',
    description:
      'Checks if robots.txt blocks the bots of AI search and assistants. OpenAI says that a site that blocks OAI-SearchBot is not shown in ChatGPT search answers. Bots that open a page because a user asks (ChatGPT-User, Perplexity-User) may not follow robots.txt.',
    category: 'crawlability',
    maxPoints: 18,
  },
  {
    key: 'waf_detection',
    displayName: 'Firewall',
    description:
      'Checks if a firewall (WAF) or bot protection turns bots away. It can do that when robots.txt allows them. If a site in your account refuses our own bot but sends the page to the name of a browser, we count a block. If it refuses the name of an AI bot that we send from our server, we only warn: the real bot can still get in.',
    category: 'crawlability',
    maxPoints: 15,
  },
  {
    key: 'ttfb',
    displayName: 'Loading Speed',
    description:
      'Measures how long your server needs to answer. OpenAI, Anthropic and Perplexity do not publish their time limits. A fast answer is safer, because some bots fetch the page while a person waits. Our limits (0.5, 1 and 1.5 seconds) are our own choice.',
    category: 'crawlability',
    maxPoints: 10,
  },
  {
    key: 'xml_sitemap',
    displayName: 'Site Map',
    description:
      'Checks for a valid XML sitemap. A sitemap lists your pages and helps Google and Bing find them. OpenAI, Anthropic and Perplexity do not say if their bots read it. A small site with good links may not need one.',
    category: 'crawlability',
    maxPoints: 10,
  },
  {
    key: 'ai_meta_directives',
    displayName: 'Meta Tags',
    description:
      'Looks for the meta tags noindex, noai and noimageai. noindex keeps a page out of Google. noai and noimageai ask AI systems not to use the page. We know of no large AI company that says it follows them.',
    category: 'crawlability',
    maxPoints: 8,
  },
  {
    key: 'html_size',
    displayName: 'Page Size',
    description:
      'Measures the size of the HTML. Googlebot reads the first 2 MB for Search. OpenAI, Anthropic and Perplexity do not publish a limit. A smaller page is faster, and an AI agent pays for every word it reads. Under 150 KB gets full points. This limit is our own choice.',
    category: 'crawlability',
    maxPoints: 7,
  },
  {
    key: 'paywall',
    displayName: 'Paywall Block',
    description:
      'Looks for signs of a paywall or a login. A bot without a login gets only the free part of the page.',
    category: 'crawlability',
    maxPoints: 5,
  },
  {
    key: 'llm_txt',
    displayName: 'LLM File',
    description:
      'Checks your llms.txt against the spec at llmstxt.org: an H1 site name, a blockquote summary, and H2 sections listing key pages as annotated markdown links. Graded, not pass/fail - a file that tools cannot parse scores near zero, and links to markdown versions of your pages score highest. Some coding agents and tools read this file. Google Search ignores it, and we know of no large AI search engine that says it uses it.',
    category: 'crawlability',
    maxPoints: 4,
  },
  {
    key: 'alt_text',
    displayName: 'Image Descriptions',
    description:
      'Measures how many images have an alt text or are correctly marked as decorative. An alt text tells people who cannot see the image, and software that reads only text, what the image shows.',
    category: 'crawlability',
    maxPoints: 3,
  },
  {
    key: 'internal_links',
    displayName: 'Internal Links',
    description:
      'Counts links to other pages of your site. People and bots follow these links to find more pages.',
    category: 'crawlability',
    maxPoints: 2,
  },

  // ── Agent Readiness Metrics (bonus-only; no weight/maxPoints) ────────
  {
    key: 'mcp_server_card',
    displayName: 'MCP Server Card',
    description:
      'Checks for an MCP server card in /.well-known/ai-catalog.json, the address in the standard. A card at an older address also counts. We do not know of an AI assistant that looks for this file on its own. Bonus-only: adds +1 to your total score when detected, never subtracts.',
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
      'Detects webMCP tool declarations in your page: script-level integrations that let AI agents in a browser call functions on your site. WebMCP is an experiment in Chrome and Edge, and its names still change. We look for the names of today and for the older one. Bonus-only: adds +1 to your total score when detected, never subtracts.',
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
      'Checks for an Agent Skills index at /.well-known/agent-skills/index.json: instructions that AI agents can load to work with your site or product. An index at the older address also counts. Bonus-only: adds +1 to your total score when detected, never subtracts.',
    category: 'agent_readiness',
  },
  {
    key: 'ucp',
    displayName: 'UCP Commerce',
    description:
      'Checks for a Universal Commerce Protocol manifest at /.well-known/ucp. UCP is an open standard for buying through AI agents. Google uses it for AI Mode and Gemini. ChatGPT has its own way: a product feed. Bonus-only: adds +1 to your total score when detected, never subtracts.',
    category: 'agent_readiness',
  },
  {
    key: 'x402',
    displayName: 'x402 Payments',
    description:
      'Checks for an x402 discovery manifest at /.well-known/x402.json, which lists resources that AI agents can pay for over HTTP 402. The x402 documentation does not name this file. Bonus-only: adds +1 to your total score when detected, never subtracts.',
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
