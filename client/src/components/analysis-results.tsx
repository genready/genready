import type { AnalysisReport } from '@shared/schemas/reports';
import { measuredExtractableContent } from '@shared/extractableContent';
import { CrawlabilityAnalysis } from './crawlability-analysis';
import { AgentReadiness } from './agent-readiness';

interface AnalysisResultsProps {
  report: AnalysisReport;
}

export function AnalysisResults({ report }: AnalysisResultsProps) {
  const deterministicData = report.deterministicData as any;

  return (
    <>
      <div id="analysis-results" className="space-y-8 scroll-mt-20">
        <div className="space-y-8">
          {/* Crawlability Analysis */}
          {deterministicData?.crawlability_analysis && (
            <CrawlabilityAnalysis
              data={deterministicData.crawlability_analysis}
              pageType={deterministicData?.enhanced_schema_analysis?.likelyPageType}
              jsVisibilityGap={deterministicData?.jsVisibilityGap ?? null}
              extractableContent={measuredExtractableContent(deterministicData)}
            />
          )}

          {/* Agent Readiness (bonus-only) - absent on reports predating the feature */}
          {deterministicData?.agent_readiness_analysis && (
            <AgentReadiness
              data={deterministicData.agent_readiness_analysis}
              pageUrl={report.url}
            />
          )}
        </div>
      </div>
    </>
  );
}
