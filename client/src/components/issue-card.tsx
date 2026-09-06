import { useState } from 'react';
import { Link } from 'wouter';
import { ChevronDown } from 'lucide-react';
import type { AggregatedIssue } from '../lib/api-domains';
import { LearnMore } from '@/components/ui/learn-more-button';
import { SeverityBadge, bySeverity } from '@/components/ui/severity-badge';
import {
  formatAffectedCount,
  hasEvidenceLine,
  formatEvidenceLine,
  formatRescanLabel,
  formatExamplesHeading,
} from '../lib/issue-impact-format';

interface Props {
  issue: AggregatedIssue;
  onRescan?: (urls: string[]) => void;
  rescanPending?: boolean;
}

/**
 * Collapsed, a card carries only what you need to triage it: what broke, how
 * bad, which half of the score it belongs to, and how many pages it touches.
 *
 * Everything else - the problem description, the fix, the sampling evidence
 * behind an extrapolated count, the affected pages - lives in the expanded
 * body under its own labelled block. A collapsed row that also carried the
 * fix and the evidence made a list of ten issues unreadable, and truncating
 * the fix to one line meant the visible half was rarely the useful half.
 */
export function IssueCard({ issue, onRescan, rescanPending }: Props) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="border border-slate-200 bg-white rounded-xl overflow-hidden shadow-sm shadow-slate-100/50">
      <button
        onClick={() => setExpanded((e) => !e)}
        className="w-full flex items-center justify-between gap-3 p-4 text-left hover:bg-slate-50 transition-colors"
        aria-expanded={expanded}
      >
        <div className="flex-1 min-w-0 flex items-center gap-2 flex-wrap">
          {/* The category chip is gone: the list is now grouped under
              Crawlability and Content headings, so repeating it per row said
              nothing the heading had not already said. */}
          <SeverityBadge severity={issue.maxSeverity} />
          <span className="font-semibold text-slate-800">{issue.metric}</span>
          <span className="text-sm text-slate-600">{formatAffectedCount(issue)}</span>
        </div>
        <ChevronDown
          className={`h-4 w-4 flex-shrink-0 text-slate-500 transition-transform ${
            expanded ? 'rotate-180' : ''
          }`}
          aria-hidden
        />
      </button>

      {expanded && (
        <div className="border-t border-slate-100">
          <dl className="px-4 py-3 space-y-3">
            {issue.commonProblem && (
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  What is wrong
                </dt>
                <dd className="text-sm text-slate-700 mt-1">{issue.commonProblem}</dd>
              </div>
            )}
            <div>
              <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                How to fix it
              </dt>
              <dd className="text-sm text-slate-700 mt-1">{issue.commonFix}</dd>
            </div>
            {hasEvidenceLine(issue) && (
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  How we counted
                </dt>
                <dd className="text-sm text-slate-600 mt-1">{formatEvidenceLine(issue)}</dd>
              </div>
            )}
          </dl>

          <div className="px-4 pb-3 flex flex-wrap items-center gap-3">
            <LearnMore metricKey={issue.metric} className="mt-0" />
            {onRescan && (
              <button
                className="px-3 py-1.5 text-xs font-medium bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
                disabled={rescanPending}
                onClick={(e) => {
                  e.stopPropagation();
                  onRescan(issue.examplePages.map((p) => p.url));
                }}
              >
                {rescanPending ? 'Starting…' : formatRescanLabel(issue)}
              </button>
            )}
          </div>

          {issue.examplePages.length > 0 && (
            <>
              <div className="px-4 pt-2 pb-1 text-xs font-semibold uppercase tracking-wide text-slate-500 border-t border-slate-100">
                {formatExamplesHeading(issue)}
              </div>
              {/* Worst first, like the issues list above it. The server picks
                  which pages land here by round-robining across sections so the
                  rescan button stays representative; that decides membership,
                  not reading order, and the button posts all of them either
                  way. */}
              <div className="divide-y divide-slate-100">
                {[...issue.examplePages].sort(bySeverity).map((p) => {
                  let pathname: string;
                  try {
                    pathname = new URL(p.url).pathname;
                  } catch {
                    pathname = p.url;
                  }
                  return (
                    <Link
                      key={p.reportId}
                      href={`/report/${p.reportId}`}
                      className="block px-4 py-2 text-sm hover:bg-slate-50 transition-colors"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <span className="truncate text-blue-700">{pathname}</span>
                        <SeverityBadge severity={p.severity} className="flex-shrink-0" />
                      </div>
                    </Link>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
