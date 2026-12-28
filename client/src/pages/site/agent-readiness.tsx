/** Agent readiness: what the scan found out about the access and the standards for AI agents. */
import { AgentStandardsCard } from '@/components/agent-standards-card';
import { AiAccessMap } from '@/components/ai-access-map';
import { LlmsCoverageCard } from '@/components/llms-coverage-card';
import { SchemaConsistencyCard } from '@/components/schema-consistency-card';
import type { SiteAnalysisSummary } from '@/lib/api-domains';

interface AgentReadinessPartProps {
  report: SiteAnalysisSummary;
  readOnly?: boolean;
}

export function AgentReadinessPart({ report, readOnly }: AgentReadinessPartProps) {
  const checks = report.siteChecks;
  return (
    <div className="space-y-8">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <AiAccessMap check={checks?.aiAccess} readOnly={readOnly} />
        <LlmsCoverageCard check={checks?.llmsTxt} readOnly={readOnly} />
        <AgentStandardsCard check={checks?.agentStandards} readOnly={readOnly} />
      </div>
      <SchemaConsistencyCard check={checks?.schemaConsistency} readOnly={readOnly} />
    </div>
  );
}
