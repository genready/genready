import { letterGrade, verdictLine } from '@shared/siteGrades';
import { isCheckError, type SiteChecks } from '@shared/siteChecks';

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

function ScoreChip({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline gap-1.5 rounded-lg bg-white/60 border border-gray-200 px-3 py-1.5">
      <span className="text-xs uppercase tracking-wide text-gray-500">{label}</span>
      <span className="text-sm font-semibold text-gray-900">{value}</span>
    </div>
  );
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
      className="rounded-2xl border border-gray-200 bg-gradient-to-br from-slate-50 to-white p-6 sm:p-8"
    >
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-6">
        <div className="min-w-0">
          <div className="text-sm text-gray-500">Site Health Report</div>
          <h1 id="report-heading" className="text-2xl font-semibold truncate">
            {props.hostname}
          </h1>
          <p className="mt-2 text-gray-700">{verdict}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <ScoreChip label="Content" value={content.toFixed(0)} />
            <ScoreChip label="Agent access" value={crawlability.toFixed(0)} />
            {agents && (
              <ScoreChip label="Agent standards" value={`${agents.count} of ${agents.total}`} />
            )}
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
            <div className="mt-3 text-xs text-gray-400">
              Completed {new Date(props.completedAt).toLocaleString()}
            </div>
          )}
        </div>
        <div className="flex sm:flex-col items-center gap-4 shrink-0">
          <div className="text-center">
            <div className="text-6xl sm:text-7xl font-bold leading-none tracking-tight">
              {letterGrade(overall)}
            </div>
            <div className="mt-1 text-sm text-gray-500">{overall.toFixed(1)} / 100</div>
          </div>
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
