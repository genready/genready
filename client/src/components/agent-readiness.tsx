import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { useHelpPanel } from '@/components/ui/help-panel';
import { Bot, CheckCircle, Circle, HelpCircle, MinusCircle, Sparkles } from 'lucide-react';
import { cn } from '@/lib/utils';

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
  detectedCount: number;
  bonusPoints: number;
  summary: string;
}

interface AgentReadinessProps {
  data: AgentReadinessData;
}

/** Row order, display names, and help-panel keys (must match metric-help.ts). */
const STANDARDS: { field: keyof AgentReadinessData; name: string; helpKey: string }[] = [
  { field: 'mcpServerCard', name: 'MCP Server Card', helpKey: 'MCP Server Card' },
  { field: 'a2aAgentCard', name: 'A2A Agent Card', helpKey: 'A2A Agent Card' },
  { field: 'webmcp', name: 'webMCP', helpKey: 'webMCP' },
  { field: 'nlweb', name: 'NLWeb', helpKey: 'NLWeb' },
  { field: 'markdownNegotiation', name: 'Markdown for Agents', helpKey: 'Markdown for Agents' },
  { field: 'agentSkillsIndex', name: 'Agent Skills', helpKey: 'Agent Skills' },
  { field: 'ucp', name: 'UCP Commerce', helpKey: 'UCP Commerce' },
  { field: 'x402', name: 'x402 Payments', helpKey: 'x402 Payments' },
];

const statusConfig = {
  detected: {
    label: 'Detected',
    className: 'bg-emerald-100 text-emerald-700',
    icon: CheckCircle,
  },
  not_detected: {
    label: 'Not found',
    className: 'bg-slate-100 text-slate-500',
    icon: Circle,
  },
  unknown: {
    label: "Couldn't check",
    className: 'bg-amber-50 text-amber-600',
    icon: MinusCircle,
  },
} as const;

export function AgentReadiness({ data }: AgentReadinessProps) {
  const { openHelp } = useHelpPanel();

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
                <Badge
                  variant="secondary"
                  className="bg-emerald-50 text-emerald-700 text-[10px] font-medium inline-flex items-center gap-1"
                >
                  <Sparkles className="w-2.5 h-2.5" />
                  Bonus only - adds up to +4, never subtracts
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
                  <span className="text-emerald-600 font-medium">
                    {' '}
                    (+{data.bonusPoints} added to your total score)
                  </span>
                )}
              </>
            ) : (
              <>
                No agent interfaces detected - like almost every site on the web today. These
                standards are how AI agents will find, query, and buy from websites. Adding even
                one puts you ahead of the curve.
              </>
            )}
          </p>
        </div>

        {/* Standards rows */}
        <div className="border-t border-slate-100">
          {STANDARDS.map(({ field, name, helpKey }) => {
            const result = data[field] as AgentDetectorResult | undefined;
            const status = result?.status ?? 'unknown';
            const config = statusConfig[status] ?? statusConfig.unknown;
            return (
              <div
                key={field}
                className="flex items-start gap-3 py-3 px-5 sm:px-6 border-b border-slate-100 last:border-b-0"
                data-testid={`agent-standard-${field}`}
              >
                <div className="flex-shrink-0 pt-0.5" style={{ minWidth: '110px' }}>
                  <Badge
                    variant="secondary"
                    className={cn(
                      'text-xs font-medium inline-flex items-center gap-1',
                      config.className,
                    )}
                  >
                    <config.icon className="w-3 h-3" strokeWidth={2.5} />
                    {config.label}
                  </Badge>
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-slate-800">{name}</p>
                  <p className="text-xs text-slate-500 mt-0.5">{result?.message ?? ''}</p>
                </div>
                <button
                  onClick={() => openHelp(helpKey)}
                  className="flex-shrink-0 text-slate-400 hover:text-blue-600 transition-colors pt-0.5"
                  aria-label={`Learn more about ${name}`}
                  data-testid={`agent-standard-help-${field}`}
                >
                  <HelpCircle className="w-4 h-4" />
                </button>
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
