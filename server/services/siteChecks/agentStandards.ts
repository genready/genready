import type { AgentStandardsResult, AgentStandardEntry } from '@shared/siteChecks';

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
    label: 'Markdown content negotiation',
    fix: 'Serve text/markdown when clients send Accept: text/markdown - agents get clean content at a fraction of the tokens.',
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

export function computeAgentStandards(
  reports: Array<Record<string, unknown> | undefined>,
): AgentStandardsResult {
  const detectedKeys = new Set<string>();
  for (const report of reports) {
    if (!report) continue;
    for (const { key } of AGENT_STANDARDS) {
      const entry = report[key] as { status?: string } | undefined;
      if (entry?.status === 'detected') detectedKeys.add(key);
    }
  }

  const standards: AgentStandardEntry[] = AGENT_STANDARDS.map((s) => ({
    key: s.key,
    label: s.label,
    detected: detectedKeys.has(s.key),
    fix: s.fix,
  }));

  return {
    status: detectedKeys.size > 0 ? 'pass' : 'warn',
    detectedCount: detectedKeys.size,
    totalCount: AGENT_STANDARDS.length,
    standards,
  };
}
