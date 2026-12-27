import {
  isCheckError,
  type AgentStandardsResult,
  type AgentStandardEntry,
  type MarkdownCoverage,
  type SiteChecks,
} from '@shared/siteChecks';
import { asMarkdownDetails, type MarkdownReason } from '@shared/agentReadiness';
import { MD_CHECK_NAME, mdSiteFix } from '@shared/content/markdownForAgents';
import { DEFAULT_CONTENT_SIGNAL_LINE } from '@shared/aiUsagePreferences';
import { analyzeAiUsagePreferences } from './aiUsagePreferences';

export const AI_USAGE_KEY = 'aiUsagePreferences';
const MAX_AI_USAGE_ISSUES = 20;

export const MD_KEY = 'markdownNegotiation';
const LIST_CAP = 10;

/**
 * Site-level rollup of per-page agent_readiness_analysis detections.
 * These standards are domain-scoped by nature, so any-page-detected counts.
 * Keys mirror AgentReadinessReport in server/services/agentReadinessAnalysis.ts.
 */
export const AGENT_STANDARDS: ReadonlyArray<{ key: string; label: string; fix: string }> = [
  {
    key: 'mcpServerCard',
    label: 'MCP server card',
    fix: 'If you run an MCP server, publish a server card and list it in /.well-known/ai-catalog.json, the address in the standard. GenReady still looks for the older address, /.well-known/mcp/server-card.json.',
  },
  {
    key: 'a2aAgentCard',
    label: 'A2A agent card',
    fix: 'Publish /.well-known/agent-card.json (A2A agent card) so other agents can discover and delegate to your services.',
  },
  {
    key: 'webmcp',
    label: 'WebMCP',
    fix: 'Register tools for browser agents with WebMCP. It is an experiment in Chrome and Edge and its names still change, so follow the Chrome guide of today.',
  },
  {
    key: 'nlweb',
    label: 'NLWeb',
    fix: 'Add an NLWeb conversational endpoint so that software can ask your site a question in plain language.',
  },
  {
    key: 'markdownNegotiation',
    label: MD_CHECK_NAME,
    fix: mdSiteFix({ state: 'none' }),
  },
  {
    key: 'agentSkillsIndex',
    label: 'Agent skills index',
    fix: 'Publish an agent skills index at /.well-known/agent-skills/index.json, the address in the draft. GenReady still looks for the older address, /.well-known/skills/index.json.',
  },
  {
    key: 'ucp',
    label: 'UCP (commerce)',
    fix: 'Publish a Universal Commerce Protocol discovery document so that shopping agents that support UCP, such as Google AI Mode and Gemini, can buy from your store.',
  },
  {
    key: 'x402',
    label: 'x402 (payments)',
    fix: 'Support HTTP 402 with x402 payment headers so agents can pay for API access or content programmatically.',
  },
  {
    key: AI_USAGE_KEY,
    label: 'AI usage preferences (Content Signals)',
    fix: `Add "${DEFAULT_CONTENT_SIGNAL_LINE}" to the User-agent: * group of robots.txt, and to each AI crawler's own group.`,
  },
];

/** The fix plan action that asks for a standard. Its finding is fingerprinted with this id. */
export function agentStandardActionId(key: string): string {
  return `check-agent-${key.toLowerCase()}`;
}

/** The Markdown for agents result of a run, or undefined when it has none. */
export function markdownCoverage(
  checks: SiteChecks | null | undefined,
): MarkdownCoverage | undefined {
  if (!checks || isCheckError(checks.agentStandards)) return undefined;
  return checks.agentStandards.standards.find((s) => s.key === MD_KEY)?.coverage;
}

/** With at most 1 of 20 pages without an answer, the pages that answered decide. */
const PAGES_PER_UNKNOWN = 20;

/**
 * True when too many pages gave no answer on Markdown for agents: one of them
 * can be the page with the problem, or the page that has it. Without a limit,
 * one page that always times out would keep a finding open for ever.
 */
export function markdownUndecided(checks: SiteChecks | null | undefined): boolean {
  const { checkedPages = 0, unknownPages = 0 } = markdownCoverage(checks) ?? {};
  return unknownPages * PAGES_PER_UNKNOWN > checkedPages + unknownPages;
}

/**
 * True when robots.txt could not be read, so the run has no answer on AI usage
 * preferences. The standards check has a result then, but not for this one.
 */
export function aiUsageUnread({ aiAccess, agentStandards }: SiteChecks): boolean {
  if (!isCheckError(aiAccess) || isCheckError(agentStandards)) return false;
  const entry = agentStandards.standards.find((s) => s.key === AI_USAGE_KEY);
  return entry?.aiUsageIssues === undefined;
}

export interface AgentStandardsPage {
  url: string;
  agentReadiness?: Record<string, unknown>;
}

type MdEntry = { status?: string; details?: unknown } | undefined;

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

export function computeMarkdownCoverage(pages: AgentStandardsPage[]): MarkdownCoverage {
  let checkedPages = 0;
  let servedPages = 0;
  let viaAlternatePages = 0;
  let unknownPages = 0;
  const failing: Array<{ url: string; reason: MarkdownReason | null }> = [];
  const varyMissing: string[] = [];
  const savings: number[] = [];

  for (const { url, agentReadiness } of pages) {
    const entry = agentReadiness?.[MD_KEY] as MdEntry;
    if (!entry?.status) continue;
    if (entry.status === 'unknown') {
      unknownPages++;
      continue;
    }
    checkedPages++;
    const details = asMarkdownDetails(entry.details);
    if (entry.status === 'detected') {
      servedPages++;
      if (details?.source === 'alternate') viaAlternatePages++;
      if (details?.warnings.includes('vary_missing')) varyMissing.push(url);
      if (details?.savingsPct != null) savings.push(details.savingsPct);
    } else {
      failing.push({ url, reason: details?.reason ?? null });
    }
  }

  failing.sort((a, b) => a.url.localeCompare(b.url));
  varyMissing.sort();
  return {
    checkedPages,
    servedPages,
    viaAlternatePages,
    unknownPages,
    failingPages: failing.slice(0, LIST_CAP),
    failingPagesTotal: failing.length,
    varyMissingPages: varyMissing.slice(0, LIST_CAP),
    varyMissingTotal: varyMissing.length,
    medianSavingsPct: median(savings),
  };
}

/** A reason that covers more than half of the failing pages, if one does. */
function topReason(pages: AgentStandardsPage[], total: number): MarkdownReason | undefined {
  const counts = new Map<MarkdownReason, number>();
  for (const { agentReadiness } of pages) {
    const entry = agentReadiness?.[MD_KEY] as MdEntry;
    if (entry?.status !== 'not_detected') continue;
    const reason = asMarkdownDetails(entry.details)?.reason;
    if (reason) counts.set(reason, (counts.get(reason) ?? 0) + 1);
  }
  for (const [reason, n] of counts) if (n > total / 2) return reason;
  return undefined;
}

function markdownFix(c: MarkdownCoverage, pages: AgentStandardsPage[]): string {
  // Nothing could be checked, so there is nothing to advise yet.
  if (c.checkedPages === 0 && c.unknownPages > 0) return '';
  if (c.servedPages === 0) return mdSiteFix({ state: 'none' });
  if (c.failingPagesTotal > 0) {
    return mdSiteFix({
      state: 'partial',
      failing: c.failingPagesTotal,
      checked: c.checkedPages,
      topReason: topReason(pages, c.failingPagesTotal),
    });
  }
  if (c.varyMissingTotal > 0) return mdSiteFix({ state: 'vary' });
  return mdSiteFix({ state: 'complete' });
}

/**
 * `robotsTxt` is the site's file when the run read one. It is the truth for
 * AI usage preferences; page reports are the fallback for runs without it.
 */
export function computeAgentStandards(
  pages: AgentStandardsPage[],
  robotsTxt?: string | null,
): AgentStandardsResult {
  const prefs = typeof robotsTxt === 'string' ? analyzeAiUsagePreferences(robotsTxt) : null;
  const pageKeys = new Set<string>();
  for (const { agentReadiness } of pages) {
    if (!agentReadiness) continue;
    for (const { key } of AGENT_STANDARDS) {
      const entry = agentReadiness[key] as { status?: string } | undefined;
      if (entry?.status === 'detected') pageKeys.add(key);
    }
  }
  const isDetected = (key: string): boolean =>
    key === AI_USAGE_KEY && prefs ? prefs.detected : pageKeys.has(key);

  const coverage = computeMarkdownCoverage(pages);
  const standards: AgentStandardEntry[] = AGENT_STANDARDS.map((s) => {
    const entry: AgentStandardEntry = {
      key: s.key,
      label: s.label,
      detected: isDetected(s.key),
      fix: s.fix,
    };
    if (s.key === AI_USAGE_KEY && prefs) {
      return {
        ...entry,
        aiUsageIssues: prefs.issues
          .filter((i) => i.severity !== 'info' && i.code !== 'missing')
          .slice(0, MAX_AI_USAGE_ISSUES),
      };
    }
    if (s.key !== MD_KEY) return entry;
    return { ...entry, fix: markdownFix(coverage, pages), coverage };
  });

  // AI usage preferences is informational: it shows as a row but does not
  // count toward the site's standards, its status or its verdict line.
  const counted = standards.filter((s) => s.key !== AI_USAGE_KEY);
  const detectedCount = counted.filter((s) => s.detected).length;
  return {
    status: detectedCount > 0 ? 'pass' : 'warn',
    detectedCount,
    totalCount: counted.length,
    standards,
  };
}
