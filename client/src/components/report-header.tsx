import { verdictLine } from '@shared/siteGrades';
import { isCheckError, type SiteChecks } from '@shared/siteChecks';
import { ScoreRingCluster } from '@/components/score-ring-cluster';

interface ReportHeaderProps {
  hostname: string;
  scores: { overall?: number; content?: number; crawlability?: number };
  siteChecks: SiteChecks | null;
  completedAt: string | null;
  /** Overall score delta vs previous run, null when no previous run. */
  deltaOverall: number | null;
  onRerun: () => void;
  rerunLabel: string;
  rerunDisabled: boolean;
}

function agentDetected(siteChecks: SiteChecks | null): { count: number; total: number } | null {
  if (!siteChecks || isCheckError(siteChecks.agentStandards)) return null;
  return {
    count: siteChecks.agentStandards.detectedCount,
    total: siteChecks.agentStandards.totalCount,
  };
}

export function ReportHeader(props: ReportHeaderProps) {
  const overall = props.scores.overall ?? 0;
  const content = props.scores.content ?? 0;
  const crawlability = props.scores.crawlability ?? 0;
  const agents = agentDetected(props.siteChecks);
  const verdict = verdictLine({
    content,
    crawlability,
    agentDetectedCount: agents ? agents.count : null,
  });

  return (
    <section
      aria-labelledby="report-heading"
      className="rounded-2xl border border-slate-200 bg-gradient-to-br from-slate-50 to-white p-6 sm:p-8"
    >
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-6">
        <div className="min-w-0">
          <div className="text-sm text-slate-500">Site Health Report</div>
          <h1 id="report-heading" className="text-2xl font-semibold truncate">
            {props.hostname}
          </h1>
          <p className="mt-2 text-slate-700">{verdict}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            {props.deltaOverall !== null && (
              <div
                className={`flex items-center gap-1 rounded-lg px-3 py-1.5 text-sm font-medium ${
                  props.deltaOverall >= 0
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : 'bg-red-50 text-red-700 border border-red-200'
                }`}
              >
                {props.deltaOverall >= 0 ? '▲' : '▼'} {Math.abs(props.deltaOverall).toFixed(1)}{' '}
                since last run
              </div>
            )}
          </div>
          {props.completedAt && (
            <div className="mt-3 text-xs text-slate-400">
              Completed {new Date(props.completedAt).toLocaleString()}
            </div>
          )}
        </div>
        <div className="flex flex-col items-center gap-4 shrink-0 w-full sm:w-auto sm:min-w-[20rem]">
          <ScoreRingCluster
            overall={overall}
            items={[
              { key: 'content', label: 'Content', value: content },
              { key: 'agent-access', label: 'Agent access', value: crawlability },
            ]}
            badge={agents ? { label: 'Agents', count: agents.count, total: agents.total } : null}
          />
          <button
            className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 text-sm whitespace-nowrap"
            disabled={props.rerunDisabled}
            onClick={props.onRerun}
          >
            {props.rerunLabel}
          </button>
        </div>
      </div>
    </section>
  );
}
