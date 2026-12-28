/** Agent readiness: what the scan found out about the access and the standards for AI agents. */
import { AgentStandardsCard } from '@/components/agent-standards-card';
import { AiAccessMap } from '@/components/ai-access-map';
import { LlmsCoverageCard } from '@/components/llms-coverage-card';
import { SchemaConsistencyCard } from '@/components/schema-consistency-card';
import type { SiteAnalysisSummary } from '@/lib/api-domains';

export function AgentReadinessPart({ report }: { report: SiteAnalysisSummary }) {
  const checks = report.siteChecks;
  return (
    <div className="space-y-8">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <AiAccessMap check={checks?.aiAccess} />
        <LlmsCoverageCard check={checks?.llmsTxt} />
        <AgentStandardsCard check={checks?.agentStandards} />
      </div>
      <SchemaConsistencyCard check={checks?.schemaConsistency} />
    </div>
  );
}
