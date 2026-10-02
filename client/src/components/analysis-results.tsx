import type { AnalysisReport } from '@shared/schemas/reports';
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
              rawStaticWordCount={deterministicData?.rawStaticWordCount ?? null}
              extractedWordCount={deterministicData?.extractedWordCount ?? null}
              extractableContent={deterministicData?.extractableContent ?? null}
            />
          )}

          {/* Agent Readiness (bonus-only) - absent on reports predating the feature */}
          {deterministicData?.agent_readiness_analysis && (
            <AgentReadiness data={deterministicData.agent_readiness_analysis} />
          )}
        </div>
      </div>
    </>
  );
}
