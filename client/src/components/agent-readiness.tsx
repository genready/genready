import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { CollapsibleMetric, type MetricStatus } from '@/components/ui/collapsible-metric';
import { LearnMore } from '@/components/ui/learn-more-button';
import { Link } from 'wouter';
import { Bot, Check, X, AlertTriangle } from 'lucide-react';
import { asMarkdownDetails } from '@shared/agentReadiness';
import {
  MD_ROW_VALUES,
  MD_VARY_NOTE,
  MD_WARNING_MESSAGES,
  mdFixSteps,
  mdHelpLink,
  mdResultMessage,
} from '@shared/content/markdownForAgents';
import { MarkdownEvidence } from './markdown-evidence';
import { aiUsageRow } from './ai-usage-row';
import { DEFAULT_CONTENT_SIGNAL_LINE } from '@shared/aiUsagePreferences';
import { cloudPage } from '@shared/selfHostPages';

// Mirrors server/services/agentReadinessAnalysis.ts (client copy, like crawlability-analysis.tsx does)
interface AgentDetectorResult {
  status: 'detected' | 'not_detected' | 'unknown';
  message: string;
  details?: Record<string, unknown>;
}

export interface AgentReadinessData {
  mcpServerCard: AgentDetectorResult;
  a2aAgentCard: AgentDetectorResult;
  webmcp: AgentDetectorResult;
  nlweb: AgentDetectorResult;
  markdownNegotiation: AgentDetectorResult;
  agentSkillsIndex: AgentDetectorResult;
  ucp: AgentDetectorResult;
  x402: AgentDetectorResult;
  /** Absent on reports from before 2026-10. */
  aiUsagePreferences?: AgentDetectorResult;
  detectedCount: number;
  bonusPoints: number;
  summary: string;
}

interface AgentReadinessProps {
  data: AgentReadinessData;
  /** The page that was scanned. The Markdown for agents evidence panel needs it. */
  pageUrl?: string;
}

// ── Helpers ───────────────────────────────────────────────────────────────

const SectionLabel = ({ children }: { children: React.ReactNode }) => (
  <p className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider mt-3 mb-1">
    {children}
  </p>
);

const Tip = ({ children }: { children: React.ReactNode }) => (
  <li className="text-xs text-slate-600">{children}</li>
);

/**
 * Maps our detected/not_detected/unknown vocabulary onto CollapsibleMetric's
 * internal status semantics. A missing standard is a fail, not a shrug: these
 * rows used to sit at neutral because supporting none of them was normal, but
 * a row that never reads as failing never reads as worth fixing either.
 * `unknown` stays at warn - we could not check, which is not the same as absent.
 */
function toCollapsibleStatus(status: AgentDetectorResult['status']): MetricStatus {
  if (status === 'detected') return 'pass';
  if (status === 'unknown') return 'average';
  return 'fail';
}

// The report's own three icons, not a circled variant of them: these rows sit
// in the same column as every crawlability and content row, so a standard that
// is missing should look exactly as missing as a check that failed. `className`
// tints the icon rather than filling a pill behind it. The label rides along
// for screen readers and the hover tooltip, and each row already spells the
// outcome out in `rawValueByStandard` anyway.
const badgeByStatus = {
  detected: {
    label: 'Detected',
    className: 'text-emerald-700',
    icon: Check,
  },
  not_detected: {
    label: 'Not detected',
    className: 'text-red-600',
    icon: X,
  },
  unknown: {
    label: "Couldn't check",
    className: 'text-amber-500',
    icon: AlertTriangle,
  },
} as const;

const rawValueByStandard: Record<string, Record<AgentDetectorResult['status'], string>> = {
  mcpServerCard: {
    detected: 'Card found',
    not_detected: 'No server card',
    unknown: 'Check failed',
  },
  a2aAgentCard: {
    detected: 'Card found',
    not_detected: 'No agent card',
    unknown: 'Check failed',
  },
  webmcp: {
    detected: 'Tools declared',
    not_detected: 'No tool declarations',
    unknown: 'Check failed',
  },
  nlweb: {
    detected: '/ask endpoint live',
    not_detected: 'No /ask endpoint',
    unknown: 'Check failed',
  },
  agentSkillsIndex: {
    detected: 'Skills index found',
    not_detected: 'No skills index',
    unknown: 'Check failed',
  },
  ucp: {
    detected: 'Manifest found',
    not_detected: 'No manifest',
    unknown: 'Check failed',
  },
  x402: {
    detected: 'Manifest found',
    not_detected: 'No manifest',
    unknown: 'Check failed',
  },
};

/** Row order, display names, and help-panel keys (must match metric-help.ts). */
const STANDARDS: { field: keyof AgentReadinessData; name: string; helpKey: string }[] = [
  { field: 'mcpServerCard', name: 'MCP Server Card', helpKey: 'MCP Server Card' },
  { field: 'a2aAgentCard', name: 'A2A Agent Card', helpKey: 'A2A Agent Card' },
  { field: 'webmcp', name: 'webMCP', helpKey: 'webMCP' },
  { field: 'nlweb', name: 'NLWeb', helpKey: 'NLWeb' },
  { field: 'markdownNegotiation', name: 'Markdown for agents', helpKey: 'Markdown for agents' },
  { field: 'agentSkillsIndex', name: 'Agent Skills', helpKey: 'Agent Skills' },
  { field: 'ucp', name: 'UCP Commerce', helpKey: 'UCP Commerce' },
  { field: 'x402', name: 'x402 Payments', helpKey: 'x402 Payments' },
  { field: 'aiUsagePreferences', name: 'AI usage preferences', helpKey: 'AI Usage Preferences' },
];

const TIPS_BY_STANDARD: Record<string, string[]> = {
  mcpServerCard: [
    'Describe your MCP server in a server card and list it in /.well-known/ai-catalog.json, the address in the standard. We still look for the older address, /.well-known/mcp/server-card.json',
    'Include the name, endpoint URL, and transport',
    'If your server needs auth, add OAuth discovery at /.well-known/oauth-authorization-server',
  ],
  a2aAgentCard: [
    "Publish an agent card at /.well-known/agent-card.json with your agent's name, URL, and skills",
    'Describe each skill clearly - other agents use these descriptions to decide whether to work with yours',
    'Declare your authentication requirements in the card so agents can connect securely',
  ],
  webmcp: [
    'One way: add toolname and tooldescription attributes to your existing HTML forms (declarative WebMCP)',
    'The names in the API still change, so follow the Chrome guide of today',
    'WebMCP is an experiment in Chrome and Edge. Both run an origin trial',
  ],
  nlweb: [
    'Deploy the open-source NLWeb reference implementation (github.com/nlweb-ai/NLWeb) in front of your content',
    'Publish clean schema.org markup first - NLWeb answers are built from your structured data',
    'Expose the /ask endpoint at your site root; every NLWeb instance also doubles as an MCP server',
  ],
  agentSkillsIndex: [
    "List each skill's name and description in /.well-known/agent-skills/index.json, the address in the draft. We still look for the older address, /.well-known/skills/index.json",
    'Write each skill as a SKILL.md - step-by-step instructions an agent can follow to use your product',
    'Keep descriptions specific: agents load a skill only when its description matches their task',
  ],
  ucp: [
    'Publish a UCP manifest at /.well-known/ucp declaring your services, capabilities, and payment handlers',
    'Validate it against the official UCP JSON schema before going live',
    'Shopify and Google Merchant integrations can generate the manifest for you if you sell through them',
  ],
  x402: [
    'We look for a list of your paid endpoints and prices at /.well-known/x402.json. The x402 documentation does not name this file',
    "Integrate an x402 facilitator (like Coinbase's) to verify and settle payments on your 402 responses",
    'List your services in x402 directories such as Agent.market so paying agents can find them',
  ],
  aiUsagePreferences: [
    `Add "${DEFAULT_CONTENT_SIGNAL_LINE}" under User-agent: * in robots.txt`,
    'Add the same line to each AI crawler that has its own User-agent group. That crawler does not read the * group',
    'On Cloudflare, set the signals in the managed robots.txt setting, not in the file',
  ],
};

/** Everything the Markdown for agents row shows, from the stored result. */
function markdownRow(result: AgentDetectorResult | undefined) {
  const status = result?.status ?? 'unknown';
  const details = asMarkdownDetails(result?.details);
  const rawValue =
    status === 'detected'
      ? MD_ROW_VALUES[details?.source === 'alternate' ? 'alternate' : 'negotiation']
      : MD_ROW_VALUES[status];
  // Reports from before 2026-10 have no details: keep their stored message.
  const message = details ? mdResultMessage(status, details) : (result?.message ?? '');
  const warning = details?.warnings.includes('vary_missing')
    ? MD_WARNING_MESSAGES.vary_missing
    : null;
  // Without details, only a not_detected row has steps we can trust (the setup steps).
  const steps = details || status === 'not_detected' ? mdFixSteps(details) : [];
  const { href, text } = mdHelpLink(details);
  const helpLink = { href: cloudPage(href), text };
  return { rawValue, message, warning, steps, details, helpLink };
}

export function AgentReadiness({ data, pageUrl }: AgentReadinessProps) {
  return (
    <Card
      id="agent-readiness"
      className="border-0 shadow-lg shadow-slate-200/50 rounded-2xl overflow-hidden scroll-mt-20"
      data-testid="agent-readiness-section"
    >
      <CardContent className="p-0">
        {/* Header */}
        <div className="p-5 sm:p-6 pb-4">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 bg-gradient-to-br from-violet-400 to-purple-600 rounded-xl flex items-center justify-center shadow-lg shadow-violet-500/30 flex-shrink-0">
              <Bot className="w-6 h-6 text-white" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-lg font-semibold text-slate-900">Agent Readiness</h2>
                <Badge className="bg-violet-100 text-violet-700 text-[10px] font-semibold">
                  New
                </Badge>
              </div>
              <p className="text-xs text-slate-500 mt-1">
                Can AI agents act on your site - not just read it?
              </p>
            </div>
          </div>
          <p className="text-sm text-slate-600 mt-4" data-testid="agent-readiness-summary">
            {data.detectedCount > 0 ? (
              <>
                <span className="font-semibold text-slate-900">
                  {data.detectedCount} of 8 agent standards detected
                </span>
                {data.bonusPoints > 0 && (
                  <span className="text-emerald-700 font-medium">
                    {' '}
                    (+{data.bonusPoints} added to your total score)
                  </span>
                )}
              </>
            ) : (
              <>
                No agent interfaces detected. These standards are new, and almost no site has them.
                We do not know which ones will stay. Add one only if you have a use for it, for
                example an API or a shop. You lose no points without them.
              </>
            )}
          </p>
        </div>

        {/* Standards rows */}
        <div className="border-t border-slate-100">
          {STANDARDS.map(({ field, name, helpKey }) => {
            const result = data[field] as AgentDetectorResult | undefined;
            const status = result?.status ?? 'unknown';
            const badge = badgeByStatus[status];
            const rawValue = rawValueByStandard[field as string]?.[status];
            const tips = TIPS_BY_STANDARD[field as string] ?? [];

            if (field === 'markdownNegotiation') {
              const row = markdownRow(result);
              return (
                <CollapsibleMetric
                  key={field}
                  status={toCollapsibleStatus(status)}
                  name={name}
                  rawValue={row.rawValue}
                  rawValueNote={row.warning ? MD_VARY_NOTE : undefined}
                  badgeOverride={badge}
                >
                  <SectionLabel>What we found</SectionLabel>
                  <p className="text-xs text-slate-600">{row.message}</p>
                  {row.warning && <p className="text-xs text-amber-700 mt-1">{row.warning}</p>}
                  {row.steps.length > 0 && (
                    <>
                      <SectionLabel>How to improve</SectionLabel>
                      <ul className="list-disc list-inside space-y-1">
                        {row.steps.map((step) => (
                          <Tip key={step}>{step}</Tip>
                        ))}
                      </ul>
                      {/* "~" keeps the link absolute when the report renders inside the /dashboard nest. */}
                      <Link
                        href={`~${row.helpLink.href}`}
                        className="text-xs font-medium text-violet-700 underline mt-2 inline-block"
                      >
                        {row.helpLink.text}
                      </Link>
                    </>
                  )}
                  {row.details && pageUrl && (
                    <MarkdownEvidence url={pageUrl} details={row.details} />
                  )}
                  <LearnMore metricKey={helpKey} />
                </CollapsibleMetric>
              );
            }

            if (field === 'aiUsagePreferences') {
              const row = aiUsageRow(result);
              const rowStatus: MetricStatus =
                !row.checked || (status === 'detected' && row.hasErrors)
                  ? 'average'
                  : toCollapsibleStatus(status);
              return (
                <CollapsibleMetric
                  key={field}
                  status={rowStatus}
                  name={name}
                  rawValue={row.rawValue}
                  badgeOverride={badge}
                >
                  <SectionLabel>What we found</SectionLabel>
                  <p className="text-xs text-slate-600">{row.message}</p>
                  {row.problems.length > 0 && (
                    <>
                      <SectionLabel>Problems in robots.txt</SectionLabel>
                      <ul className="space-y-2">
                        {row.problems.map((p) => (
                          <li key={p.problem} className="text-xs text-slate-600">
                            <span className="text-slate-900">{p.problem}</span> {p.fix}
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                  {row.checked && status !== 'detected' && (
                    <>
                      <SectionLabel>How to improve</SectionLabel>
                      <ul className="list-disc list-inside space-y-1">
                        {tips.map((tip) => (
                          <Tip key={tip}>{tip}</Tip>
                        ))}
                      </ul>
                    </>
                  )}
                  <LearnMore metricKey={helpKey} />
                </CollapsibleMetric>
              );
            }

            return (
              <CollapsibleMetric
                key={field}
                status={toCollapsibleStatus(status)}
                name={name}
                rawValue={rawValue}
                badgeOverride={badge}
              >
                <SectionLabel>What we found</SectionLabel>
                <p className="text-xs text-slate-600">{result?.message ?? ''}</p>
                {status !== 'detected' && (
                  <>
                    <SectionLabel>How to improve</SectionLabel>
                    <ul className="list-disc list-inside space-y-1">
                      {tips.map((tip) => (
                        <Tip key={tip}>{tip}</Tip>
                      ))}
                    </ul>
                  </>
                )}
                <LearnMore metricKey={helpKey} />
              </CollapsibleMetric>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
