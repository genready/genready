import { useState } from 'react';
import { Link } from 'wouter';
import { Button } from '@/components/ui/button';
import { useReportPath } from '@/contexts/dashboard-context';
import { useSiteAnalysisDelta } from '../hooks/use-domains';
import type { ScoreDelta, PageDeltaEntry } from '../lib/api-domains';

interface Props {
  siteAnalysisId: string | undefined;
  watermark?: string | null;
  /** A reader of a shared report: nothing where there is no change to show. */
  readOnly?: boolean;
}

function deltaClass(delta: number | null): string {
  if (delta === null || delta === 0) return 'text-slate-500';
  return delta > 0 ? 'text-emerald-700' : 'text-red-600';
}

function formatDelta(delta: number | null): string {
  if (delta === null) return '-';
  if (delta === 0) return '0';
  return delta > 0 ? `+${delta.toFixed(1)}` : delta.toFixed(1);
}

function ScoreCell({ label, value }: { label: string; value: ScoreDelta }) {
  return (
    <div className="flex-1 min-w-0">
      <div className="text-xs uppercase tracking-wide text-slate-500 mb-1">{label}</div>
      <div className="flex items-baseline gap-2">
        <span className="text-xl font-semibold text-slate-800">
          {value.current !== null ? Math.round(value.current) : '-'}
        </span>
        <span className={`text-sm font-medium ${deltaClass(value.delta)}`}>
          {formatDelta(value.delta)}
        </span>
      </div>
      <div className="text-xs text-slate-600">
        prev {value.previous !== null ? Math.round(value.previous) : '-'}
      </div>
    </div>
  );
}

function pathname(url: string): string {
  try {
    return new URL(url).pathname || url;
  } catch {
    return url;
  }
}

function PageRow({ entry }: { entry: PageDeltaEntry }) {
  const reportPath = useReportPath();
  const content = (
    <div className="flex items-center justify-between gap-3 py-1.5 px-3 text-sm hover:bg-slate-50 transition-colors">
      <span className="truncate text-blue-700">{pathname(entry.url)}</span>
      <span className="text-xs text-slate-500 whitespace-nowrap">
        {entry.previous !== null ? Math.round(entry.previous) : '-'} →{' '}
        {entry.current !== null ? Math.round(entry.current) : '-'}{' '}
        <span className={`font-medium ${deltaClass(entry.delta)}`}>
          ({formatDelta(entry.delta)})
        </span>
      </span>
    </div>
  );
  if (entry.reportId) {
    return (
      <Link href={reportPath(entry.reportId)} className="block">
        {content}
      </Link>
    );
  }
  return content;
}

export function SiteAnalysisDeltaCard({ siteAnalysisId, watermark, readOnly }: Props) {
  const { data, isLoading } = useSiteAnalysisDelta(siteAnalysisId, watermark);
  const [showImproved, setShowImproved] = useState(true);
  const [showRegressed, setShowRegressed] = useState(true);

  if (readOnly && !data?.delta) return null;

  if (isLoading) {
    return <div className="text-sm text-slate-500 py-4">Comparing to previous run...</div>;
  }

  if (!data?.delta) {
    return (
      <div className="border-0 shadow-lg shadow-slate-200/50 rounded-xl overflow-hidden bg-white p-5 sm:p-6 text-sm text-slate-500">
        There is no earlier scan to compare with. Scan the site again to see what changed.
      </div>
    );
  }

  const { delta } = data;
  const { aggregate, pages, issues } = delta;

  const summaryBits: string[] = [];
  if (pages.improved.length > 0) summaryBits.push(`${pages.improved.length} improved`);
  if (pages.regressed.length > 0) summaryBits.push(`${pages.regressed.length} regressed`);
  if (pages.added.length > 0) summaryBits.push(`${pages.added.length} added`);
  if (pages.removed.length > 0) summaryBits.push(`${pages.removed.length} removed`);
  if (issues.comparable && issues.resolved.length > 0)
    summaryBits.push(
      `${issues.resolved.length} issue${issues.resolved.length === 1 ? '' : 's'} resolved`,
    );
  if (issues.comparable && issues.newlyRaised.length > 0)
    summaryBits.push(`${issues.newlyRaised.length} new`);

  return (
    <div className="border-0 shadow-lg shadow-slate-200/50 rounded-xl overflow-hidden bg-white">
      <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
        <h3 className="font-semibold text-slate-800">Change vs. previous run</h3>
        {summaryBits.length > 0 && (
          <span className="text-xs text-slate-500">{summaryBits.join(' · ')}</span>
        )}
      </div>

      <div className="px-4 py-4 border-b border-slate-100 flex gap-6">
        <ScoreCell label="Overall" value={aggregate.overall} />
        <ScoreCell label="Content" value={aggregate.content} />
        <ScoreCell label="Crawlability" value={aggregate.crawlability} />
      </div>

      {!issues.comparable && (
        <div className="px-4 py-3 border-b border-slate-100 text-sm text-slate-500">
          Issue counts not compared: this run and the previous one used different scan modes
          (sampled vs. targeted), so an increase or decrease here would not be a real change.
        </div>
      )}

      {issues.comparable && (issues.resolved.length > 0 || issues.newlyRaised.length > 0) && (
        <div className="px-4 py-3 border-b border-slate-100 text-sm space-y-1">
          {issues.resolved.map((i) => (
            <div key={`res-${i.metric}`} className="text-emerald-700">
              ✓ Resolved: <span className="font-medium">{i.metric}</span>
            </div>
          ))}
          {issues.newlyRaised.map((i) => (
            <div key={`new-${i.metric}`} className="text-red-700">
              ! New issue: <span className="font-medium">{i.metric}</span> on {i.delta} page
              {i.delta === 1 ? '' : 's'}
            </div>
          ))}
        </div>
      )}

      {pages.improved.length > 0 && (
        <div>
          <Button
            type="button"
            variant="ghost"
            onClick={() => setShowImproved((v) => !v)}
            className="w-full justify-between rounded-none px-4 bg-emerald-50/50 text-emerald-800 hover:bg-emerald-50 hover:text-emerald-800 border-b border-slate-100"
          >
            <span className="font-medium">Improved pages ({pages.improved.length})</span>
            <span className="text-xs">{showImproved ? 'Hide' : 'Show'}</span>
          </Button>
          {showImproved && (
            <div className="divide-y divide-slate-100">
              {pages.improved.slice(0, 10).map((p) => (
                <PageRow key={`imp-${p.url}`} entry={p} />
              ))}
              {pages.improved.length > 10 && (
                <div className="px-3 py-2 text-xs text-slate-500">
                  + {pages.improved.length - 10} more
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {pages.regressed.length > 0 && (
        <div>
          <Button
            type="button"
            variant="ghost"
            onClick={() => setShowRegressed((v) => !v)}
            className="w-full justify-between rounded-none px-4 bg-red-50/50 text-red-800 hover:bg-red-50 hover:text-red-800 border-b border-slate-100"
          >
            <span className="font-medium">Regressed pages ({pages.regressed.length})</span>
            <span className="text-xs">{showRegressed ? 'Hide' : 'Show'}</span>
          </Button>
          {showRegressed && (
            <div className="divide-y divide-slate-100">
              {pages.regressed.slice(0, 10).map((p) => (
                <PageRow key={`reg-${p.url}`} entry={p} />
              ))}
              {pages.regressed.length > 10 && (
                <div className="px-3 py-2 text-xs text-slate-500">
                  + {pages.regressed.length - 10} more
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {pages.unchanged > 0 && (
        <div className="px-4 py-2 text-xs text-slate-500">
          {pages.unchanged} page{pages.unchanged === 1 ? '' : 's'} unchanged (&lt;1 pt movement)
        </div>
      )}
    </div>
  );
}
