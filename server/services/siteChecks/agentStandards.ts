import type {
  AgentStandardsResult,
  AgentStandardEntry,
  MarkdownCoverage,
} from '@shared/siteChecks';
import { asMarkdownDetails, type MarkdownReason } from '@shared/agentReadiness';
import { MD_CHECK_NAME, mdSiteFix } from '@shared/content/markdownForAgents';

const MD_KEY = 'markdownNegotiation';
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
    fix: 'Publish /.well-known/mcp/server-card.json describing your MCP server so agents can discover programmatic access to your product.',
  },
  {
    key: 'a2aAgentCard',
    label: 'A2A agent card',
    fix: 'Publish /.well-known/agent-card.json (A2A agent card) so other agents can discover and delegate to your services.',
  },
  {
    key: 'webmcp',
    label: 'WebMCP',
    fix: 'Expose page-level tools to browser agents via a WebMCP script tag so in-browser agents can act on your pages.',
  },
  {
    key: 'nlweb',
    label: 'NLWeb',
    fix: 'Add an NLWeb conversational endpoint so AI assistants can query your content directly.',
  },
  {
    key: 'markdownNegotiation',
    label: MD_CHECK_NAME,
    fix: mdSiteFix({ state: 'none' }),
  },
  {
    key: 'agentSkillsIndex',
    label: 'Agent skills index',
    fix: 'Publish an agent skills index so agents can find task-level capabilities on your site.',
  },
  {
    key: 'ucp',
    label: 'UCP (commerce)',
    fix: 'Publish a Universal Commerce Protocol discovery document so shopping agents can transact with your store.',
  },
  {
    key: 'x402',
    label: 'x402 (payments)',
    fix: 'Support HTTP 402 with x402 payment headers so agents can pay for API access or content programmatically.',
  },
];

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

export function computeAgentStandards(pages: AgentStandardsPage[]): AgentStandardsResult {
  const detectedKeys = new Set<string>();
  for (const { agentReadiness } of pages) {
    if (!agentReadiness) continue;
    for (const { key } of AGENT_STANDARDS) {
      const entry = agentReadiness[key] as { status?: string } | undefined;
      if (entry?.status === 'detected') detectedKeys.add(key);
    }
  }

  const coverage = computeMarkdownCoverage(pages);
  const standards: AgentStandardEntry[] = AGENT_STANDARDS.map((s) => {
    const entry: AgentStandardEntry = {
      key: s.key,
      label: s.label,
      detected: detectedKeys.has(s.key),
      fix: s.fix,
    };
    if (s.key !== MD_KEY) return entry;
    return { ...entry, fix: markdownFix(coverage, pages), coverage };
  });

  return {
    status: detectedKeys.size > 0 ? 'pass' : 'warn',
    detectedCount: detectedKeys.size,
    totalCount: AGENT_STANDARDS.length,
    standards,
  };
}
