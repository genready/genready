import type { AnalysisReport } from '@shared/schemas/reports';
import { measuredExtractableContent } from '@shared/extractableContent';
import { CrawlabilityAnalysis } from './crawlability-analysis';
import { AgentReadiness } from './agent-readiness';

interface AnalysisResultsProps {
  report: AnalysisReport;
}

export function ReportCrawlability({ report }: AnalysisResultsProps) {
  const data = report.deterministicData as any;
  if (!data?.crawlability_analysis) return null;
  return (
    <CrawlabilityAnalysis
      data={data.crawlability_analysis}
      pageType={data.enhanced_schema_analysis?.likelyPageType}
      jsVisibilityGap={data.jsVisibilityGap ?? null}
      extractableContent={measuredExtractableContent(data)}
    />
  );
}

/** Bonus points only. A report from before this check has none. */
export function ReportAgentReadiness({ report }: AnalysisResultsProps) {
  const data = report.deterministicData as any;
  if (!data?.agent_readiness_analysis) return null;
  return <AgentReadiness data={data.agent_readiness_analysis} pageUrl={report.url} />;
}

/** Both, one below the other, for the print page. The web report has a tab for each. */
export function AnalysisResults({ report }: AnalysisResultsProps) {
  return (
    <div id="analysis-results" className="space-y-8 scroll-mt-20">
      <ReportCrawlability report={report} />
      <ReportAgentReadiness report={report} />
    </div>
  );
}
