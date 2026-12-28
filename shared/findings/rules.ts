/**
 * The rule registry: the one place that says what each problem IS.
 *
 * `ruleId` is the permanent identity of a check. Display names change, wording
 * changes, thresholds change; the rule id does not. Renaming one breaks every
 * finding an agent has already recorded, so retire instead: add the successor
 * and mark the old one `supersededBy`.
 *
 * The classification here is the honest part of the contract:
 *   - deterministic + apply: a file or tag either says the right thing or it
 *     does not, and one fetch proves it. An agent may change these unattended.
 *   - heuristic + propose: a real measurement against an arguable threshold.
 *   - judgment + propose: a model's read of writing. Never auto-applied, never
 *     a merge gate.
 *
 * Pure module: no crypto, no node built-ins. Imported by the browser bundle.
 */
import type { AgentPolicy, Determinism, FindingCategory, FixType } from './contract';
import { isSchemaAbsentProblem } from '../fixChecklist';

export interface Rule {
  id: string;
  /** Display name used by the checklist, the fix plan and the help articles. */
  metric: string;
  /**
   * The problem in a few plain words, for readers outside the product: the
   * client portal and the client report PDF show it in place of `metric`.
   */
  problem: string;
  category: FindingCategory;
  determinism: Determinism;
  agentPolicy: AgentPolicy;
  fixType: FixType;
  verifyMode: 'assert' | 'rescore' | 'manual';
  /** Scoring key for `rescore` verification, from server/config/metricRegistry.ts. */
  metricKey?: string;
  /** Replacement rule id, when a rule is retired. */
  supersededBy?: string;
  /**
   * Raise by 1 in the same PR whenever this rule starts or stops flagging a
   * problem it did not before (a threshold, a detector, a new case). A
   * regression on a rule whose version changed since the finding was verified
   * is not emailed: the scan changed, the site may not have.
   */
  version: number;
}

export const AI_ACCESS_RULE = 'crawl.robots.ai_blocked';
export const AI_TRAINING_RULE = 'crawl.robots.training_blocked';

function rule(r: Rule): Rule {
  return r;
}

/**
 * Metrics the checklist can emit that deliberately have no rule.
 *
 * Quick Win and the `topIssues` types are produced by the content model per
 * page: the subject is free text, so there is nothing stable to key a finding
 * on. They stay in the report UI and out of the agent contract until each has
 * its own rule.
 */
export const UNMAPPED_CHECKLIST_METRICS: readonly string[] = ['Quick Win'];

export const RULES: Record<string, Rule> = {
  // ── Content: judgment calls about writing ───────────────────────────────
  'content.entities.thin': rule({
    id: 'content.entities.thin',
    version: 1,
    metric: 'Facts & Details',
    problem: 'Few concrete facts and details',
    category: 'content',
    determinism: 'judgment',
    agentPolicy: 'propose',
    fixType: 'content',
    verifyMode: 'rescore',
    metricKey: 'Entity-to-Token Ratio',
  }),
  'content.filler.high': rule({
    id: 'content.filler.high',
    version: 1,
    metric: 'Filler Words',
    problem: 'Too many filler words',
    category: 'content',
    determinism: 'judgment',
    agentPolicy: 'propose',
    fixType: 'content',
    verifyMode: 'rescore',
    metricKey: 'Filler Words',
  }),
  'content.cohesion.low': rule({
    id: 'content.cohesion.low',
    version: 1,
    metric: 'Topic Focus',
    problem: 'Page drifts from its main topic',
    category: 'content',
    determinism: 'judgment',
    agentPolicy: 'propose',
    fixType: 'content',
    verifyMode: 'rescore',
    metricKey: 'Semantic Cohesion',
  }),
  'content.repetition.high': rule({
    id: 'content.repetition.high',
    version: 1,
    metric: 'Content Repetition',
    problem: 'Text repeats itself',
    category: 'content',
    determinism: 'judgment',
    agentPolicy: 'propose',
    fixType: 'content',
    verifyMode: 'rescore',
    metricKey: 'Content Repetition',
  }),
  // Report only: the content-score penalty behind this rests on a claim 2026
  // data contradicts, so we surface it and never act on it.
  'content.ai_text.detected': rule({
    id: 'content.ai_text.detected',
    version: 1,
    metric: 'AI Text',
    problem: 'Text has patterns common in AI writing',
    category: 'content',
    determinism: 'judgment',
    agentPolicy: 'report_only',
    fixType: 'content',
    verifyMode: 'manual',
  }),

  // ── Content: measurable, arguable thresholds ────────────────────────────
  'content.citations.thin': rule({
    id: 'content.citations.thin',
    version: 1,
    metric: 'Links to Sources',
    problem: 'Few links to sources',
    category: 'content',
    determinism: 'heuristic',
    agentPolicy: 'propose',
    fixType: 'content',
    verifyMode: 'rescore',
    metricKey: 'Outbound Citation Density',
  }),
  'content.structure.tables_lists': rule({
    id: 'content.structure.tables_lists',
    version: 1,
    metric: 'Tables and Lists',
    problem: 'Facts not in tables or lists',
    category: 'content',
    determinism: 'heuristic',
    agentPolicy: 'propose',
    fixType: 'content',
    verifyMode: 'rescore',
    metricKey: 'Table/List Density',
  }),
  'content.freshness.stale': rule({
    id: 'content.freshness.stale',
    version: 1,
    metric: 'Freshness',
    problem: 'Content not updated recently',
    category: 'content',
    determinism: 'heuristic',
    agentPolicy: 'propose',
    fixType: 'content',
    verifyMode: 'rescore',
    metricKey: 'Metadata Freshness',
  }),
  'content.author.missing': rule({
    id: 'content.author.missing',
    version: 1,
    metric: 'Author Info',
    problem: 'No author information',
    category: 'content',
    determinism: 'heuristic',
    agentPolicy: 'propose',
    fixType: 'template',
    verifyMode: 'rescore',
    metricKey: 'author_bonus',
  }),

  // ── Content: structural facts about the markup ──────────────────────────
  'content.headings.structure': rule({
    id: 'content.headings.structure',
    version: 1,
    metric: 'Heading Structure',
    problem: 'Unclear heading structure',
    category: 'content',
    determinism: 'deterministic',
    agentPolicy: 'apply',
    fixType: 'template',
    verifyMode: 'assert',
  }),
  'content.schema.missing': rule({
    id: 'content.schema.missing',
    version: 1,
    metric: 'Schema Markup',
    problem: 'No structured data (schema markup)',
    category: 'content',
    determinism: 'deterministic',
    agentPolicy: 'apply',
    fixType: 'template',
    verifyMode: 'assert',
  }),
  /**
   * Structured data is there, but of the wrong type or short of the properties
   * rich results need. Only a re-score can confirm it: the JSON-LD was present
   * all along, so "is there any JSON-LD" would call it fixed while every scan
   * still flags it, and the next scan would then report a false regression.
   */
  'content.schema.incomplete': rule({
    id: 'content.schema.incomplete',
    version: 1,
    metric: 'Schema Markup',
    problem: 'Structured data is incomplete',
    category: 'content',
    determinism: 'deterministic',
    agentPolicy: 'apply',
    fixType: 'template',
    verifyMode: 'rescore',
    metricKey: 'JSON-LD Schema',
  }),
  /** The site-wide form: some pages of a type carry the schema, others do not. */
  'content.schema.template_gap': rule({
    id: 'content.schema.template_gap',
    version: 1,
    metric: 'Schema Markup',
    problem: 'Page templates without structured data',
    category: 'content',
    determinism: 'deterministic',
    agentPolicy: 'apply',
    fixType: 'template',
    verifyMode: 'assert',
  }),

  // ── Crawlability ────────────────────────────────────────────────────────
  // Version 2: a site finding no longer counts a firewall block or a block of
  // training crawlers, and verify checks every search bot. A finding verified under version 1 can
  // come back without a change on the site.
  'crawl.robots.ai_blocked': rule({
    id: 'crawl.robots.ai_blocked',
    version: 2,
    metric: 'AI Access Rules',
    problem: 'AI crawlers blocked in robots.txt',
    category: 'crawlability',
    determinism: 'deterministic',
    agentPolicy: 'apply',
    fixType: 'config',
    verifyMode: 'assert',
  }),
  // A choice of the owner: no agent acts on it, no check asks to undo it, and it
  // is not in the reports for clients (server/ee/auditSummary.ts).
  [AI_TRAINING_RULE]: rule({
    id: AI_TRAINING_RULE,
    version: 1,
    metric: 'AI Access Rules',
    problem: 'AI training crawlers blocked in robots.txt',
    category: 'crawlability',
    determinism: 'deterministic',
    agentPolicy: 'report_only',
    fixType: 'config',
    verifyMode: 'manual',
  }),
  'crawl.meta.restrictive': rule({
    id: 'crawl.meta.restrictive',
    version: 1,
    metric: 'Meta Tag Restrictions',
    problem: 'Meta tags ask search or AI to stay away',
    category: 'crawlability',
    determinism: 'deterministic',
    agentPolicy: 'apply',
    fixType: 'template',
    verifyMode: 'assert',
  }),
  'crawl.sitemap.invalid': rule({
    id: 'crawl.sitemap.invalid',
    version: 1,
    metric: 'Site Map',
    problem: 'Site map missing or broken',
    category: 'crawlability',
    determinism: 'deterministic',
    agentPolicy: 'apply',
    fixType: 'config',
    verifyMode: 'assert',
  }),
  // Version 2: an empty alt text is right for a decorative image, and no fault.
  'crawl.images.alt_missing': rule({
    id: 'crawl.images.alt_missing',
    version: 2,
    metric: 'Image Descriptions',
    problem: 'Images without descriptions (alt text)',
    category: 'crawlability',
    determinism: 'deterministic',
    agentPolicy: 'apply',
    fixType: 'template',
    verifyMode: 'assert',
  }),
  // Serving the site over HTTPS is a hosting change, not a code edit.
  // Version 2: reads the address after redirects. An https address that
  // redirects to http now fails, without a change on the site.
  'crawl.https.missing': rule({
    id: 'crawl.https.missing',
    version: 2,
    metric: 'HTTPS',
    problem: 'Site not served over HTTPS',
    category: 'crawlability',
    determinism: 'deterministic',
    agentPolicy: 'propose',
    fixType: 'hosting',
    verifyMode: 'assert',
  }),
  // A WAF rule lives outside the repo, and confirming it needs a request from
  // outside the network, so an agent proposes and we re-measure.
  'crawl.firewall.blocks_ai': rule({
    id: 'crawl.firewall.blocks_ai',
    version: 1,
    metric: 'Firewall',
    problem: 'Firewall may turn AI crawlers away',
    category: 'crawlability',
    determinism: 'deterministic',
    agentPolicy: 'propose',
    fixType: 'infra',
    verifyMode: 'rescore',
  }),
  'crawl.paywall.detected': rule({
    id: 'crawl.paywall.detected',
    version: 1,
    metric: 'Paywall',
    problem: 'Content behind a paywall',
    category: 'crawlability',
    determinism: 'deterministic',
    agentPolicy: 'propose',
    fixType: 'template',
    verifyMode: 'rescore',
  }),
  'crawl.js_gap.high': rule({
    id: 'crawl.js_gap.high',
    version: 1,
    metric: 'JavaScript Rendering Gap',
    problem: 'Content shows only with JavaScript',
    category: 'crawlability',
    determinism: 'heuristic',
    agentPolicy: 'propose',
    fixType: 'code',
    verifyMode: 'rescore',
  }),
  'crawl.extractable_content.low': rule({
    id: 'crawl.extractable_content.low',
    version: 1,
    metric: 'Extractable Content',
    problem: 'Text extractors skip most of the text',
    category: 'crawlability',
    determinism: 'heuristic',
    agentPolicy: 'propose',
    fixType: 'code',
    verifyMode: 'rescore',
  }),
  'crawl.speed.slow': rule({
    id: 'crawl.speed.slow',
    version: 1,
    metric: 'Loading Speed',
    problem: 'Pages load slowly',
    category: 'crawlability',
    determinism: 'heuristic',
    agentPolicy: 'propose',
    fixType: 'infra',
    verifyMode: 'rescore',
  }),
  'crawl.page_size.large': rule({
    id: 'crawl.page_size.large',
    version: 1,
    metric: 'Page Size',
    problem: 'Pages are too large',
    category: 'crawlability',
    determinism: 'heuristic',
    agentPolicy: 'propose',
    fixType: 'code',
    verifyMode: 'rescore',
  }),
  'crawl.internal_links.few': rule({
    id: 'crawl.internal_links.few',
    version: 1,
    metric: 'Internal Links',
    problem: 'Few links to other pages on the site',
    category: 'crawlability',
    determinism: 'heuristic',
    agentPolicy: 'propose',
    fixType: 'content',
    verifyMode: 'rescore',
  }),

  // ── Discovery ───────────────────────────────────────────────────────────
  'discovery.llms_txt.missing': rule({
    id: 'discovery.llms_txt.missing',
    version: 1,
    metric: 'LLMs.txt',
    problem: 'No llms.txt file',
    category: 'discovery',
    determinism: 'deterministic',
    agentPolicy: 'apply',
    fixType: 'config',
    verifyMode: 'assert',
  }),
  'discovery.llms_txt.malformed': rule({
    id: 'discovery.llms_txt.malformed',
    version: 1,
    metric: 'LLMs.txt',
    problem: 'llms.txt file has format errors',
    category: 'discovery',
    determinism: 'deterministic',
    agentPolicy: 'apply',
    fixType: 'config',
    verifyMode: 'assert',
  }),
  'discovery.llms_txt.thin': rule({
    id: 'discovery.llms_txt.thin',
    version: 1,
    metric: 'LLMs.txt',
    problem: 'llms.txt lists too few pages',
    category: 'discovery',
    determinism: 'deterministic',
    agentPolicy: 'apply',
    fixType: 'config',
    verifyMode: 'assert',
  }),

  // ── Agent readiness ─────────────────────────────────────────────────────
  // One rule for all eight standards; the standard's key is the discriminator
  // that separates one finding from another.
  //
  // Each standard has its own well-known path, and the fix plan action does not
  // carry it, so verification stays manual until findings are projected from
  // the site checks themselves and can name the path to fetch.
  'agent_readiness.standard.missing': rule({
    id: 'agent_readiness.standard.missing',
    version: 1,
    metric: 'Agent Standards',
    problem: 'AI agent standards not supported',
    category: 'agent_readiness',
    determinism: 'deterministic',
    agentPolicy: 'propose',
    fixType: 'config',
    verifyMode: 'manual',
  }),
  // Markdown for agents is per route, so a site can pass the standard and
  // still miss pages, or send markdown without Vary: Accept.
  'agent_readiness.markdown.partial_coverage': rule({
    id: 'agent_readiness.markdown.partial_coverage',
    version: 1,
    metric: 'Markdown for agents',
    problem: 'No Markdown version on some pages',
    category: 'agent_readiness',
    determinism: 'deterministic',
    agentPolicy: 'propose',
    fixType: 'config',
    verifyMode: 'manual',
  }),
  'agent_readiness.markdown.vary_missing': rule({
    id: 'agent_readiness.markdown.vary_missing',
    version: 1,
    metric: 'Markdown for agents',
    problem: 'Markdown version can be cached wrongly',
    category: 'agent_readiness',
    determinism: 'deterministic',
    agentPolicy: 'propose',
    fixType: 'config',
    verifyMode: 'manual',
  }),
  // AI usage preferences (Content-Signal in robots.txt). Informational for the
  // score, but a misplaced line can change what a crawler reads.
  'agent_readiness.content_signal.missing': rule({
    id: 'agent_readiness.content_signal.missing',
    version: 1,
    metric: 'AI Usage Preferences',
    problem: 'No AI usage preferences set',
    category: 'agent_readiness',
    determinism: 'deterministic',
    agentPolicy: 'propose',
    fixType: 'config',
    verifyMode: 'manual',
  }),
  'agent_readiness.content_signal.invalid': rule({
    id: 'agent_readiness.content_signal.invalid',
    version: 1,
    metric: 'Content Signal Problems',
    problem: 'AI usage preferences have errors',
    category: 'agent_readiness',
    determinism: 'deterministic',
    agentPolicy: 'propose',
    fixType: 'config',
    verifyMode: 'manual',
  }),
};

/** Checklist metric name -> rule. Page-scoped checks only. */
const RULE_BY_CHECKLIST_METRIC: Record<string, string> = {
  'Facts & Details': 'content.entities.thin',
  'Filler Words': 'content.filler.high',
  'Links to Sources': 'content.citations.thin',
  'Topic Focus': 'content.cohesion.low',
  'Heading Structure': 'content.headings.structure',
  'Tables and Lists': 'content.structure.tables_lists',
  'Schema Markup': 'content.schema.missing',
  Freshness: 'content.freshness.stale',
  'Content Repetition': 'content.repetition.high',
  'AI Text': 'content.ai_text.detected',
  'Author Info': 'content.author.missing',
  Firewall: 'crawl.firewall.blocks_ai',
  'AI Access Rules': 'crawl.robots.ai_blocked',
  HTTPS: 'crawl.https.missing',
  'Loading Speed': 'crawl.speed.slow',
  'Site Map': 'crawl.sitemap.invalid',
  'JavaScript Rendering Gap': 'crawl.js_gap.high',
  'Extractable Content': 'crawl.extractable_content.low',
  'Page Size': 'crawl.page_size.large',
  'Meta Tag Restrictions': 'crawl.meta.restrictive',
  Paywall: 'crawl.paywall.detected',
  'Internal Links': 'crawl.internal_links.few',
  'Image Descriptions': 'crawl.images.alt_missing',
  'AI Usage Preferences': 'agent_readiness.content_signal.missing',
  'Content Signal Problems': 'agent_readiness.content_signal.invalid',
};

/**
 * Site-check action ids from server/services/fixPlanService.ts. Their `metric`
 * is ambiguous on its own: three llms.txt actions share one metric name.
 */
const RULE_BY_ACTION_ID: Record<string, string> = {
  'check-ai-access': 'crawl.robots.ai_blocked',
  'check-ai-training-access': AI_TRAINING_RULE,
  'check-llms-txt-missing': 'discovery.llms_txt.missing',
  'check-llms-txt-conformance': 'discovery.llms_txt.malformed',
  'check-llms-txt-coverage': 'discovery.llms_txt.thin',
  'check-markdown-coverage': 'agent_readiness.markdown.partial_coverage',
  'check-markdown-vary': 'agent_readiness.markdown.vary_missing',
  'check-ai-usage-problems': 'agent_readiness.content_signal.invalid',
};

/** Generated action ids: `check-schema-<pageType>-<type>`, `check-agent-<key>`. */
const RULE_BY_ACTION_ID_PREFIX: ReadonlyArray<[string, string]> = [
  ['check-schema-', 'content.schema.template_gap'],
  ['check-agent-', 'agent_readiness.standard.missing'],
];

export function ruleForChecklistMetric(metric: string): Rule | undefined {
  const id = RULE_BY_CHECKLIST_METRIC[metric];
  return id ? RULES[id] : undefined;
}

/** The rule for one checklist item. Schema Markup splits on whether any schema was found. */
export function ruleForChecklistItem(item: { metric: string; problem: string }): Rule | undefined {
  if (item.metric === 'Schema Markup' && !isSchemaAbsentProblem(item.problem)) {
    return RULES['content.schema.incomplete'];
  }
  return ruleForChecklistMetric(item.metric);
}

export function ruleForFixPlanAction(action: {
  id: string;
  metric: string;
  problem?: string;
}): Rule | undefined {
  const exact = RULE_BY_ACTION_ID[action.id];
  if (exact) return RULES[exact];

  for (const [prefix, ruleId] of RULE_BY_ACTION_ID_PREFIX) {
    if (action.id.startsWith(prefix)) return RULES[ruleId];
  }

  // Aggregated page issues (`issue-<metric slug>`) carry a checklist metric,
  // and the problem most of their pages share. Schema Markup splits on it the
  // way a page item does; with no problem it is treated as incomplete, which
  // only a re-score can confirm.
  return ruleForChecklistItem({ metric: action.metric, problem: action.problem ?? '' });
}
