import { useState } from 'react';
import { Link } from 'wouter';
import { ChevronDown } from 'lucide-react';
import type { AggregatedIssue } from '../lib/api-domains';
import { useReportPath } from '@/contexts/dashboard-context';
import { Button } from '@/components/ui/button';
import { LearnMore } from '@/components/ui/learn-more-button';
import { SeverityBadge, SeverityDot } from '@/components/ui/severity-badge';
import { formatExamplePath, toDisplayPath } from '../lib/example-path-format';
import {
  formatAffectedCount,
  hasEvidenceLine,
  formatEvidenceLine,
  formatRescanLabel,
  formatExamplesHeading,
} from '../lib/issue-impact-format';

interface Props {
  issue: AggregatedIssue;
  /** Owned by the parent so only one card in the list is ever open. */
  expanded: boolean;
  onToggle: () => void;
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
 *
 * The expanded body is laid out against one constraint: it must not outrun
 * the viewport. It used to, badly - stacked prose blocks over a single
 * full-width column of up to 25 example rows came to roughly 1,200px, so
 * opening an issue pushed every other issue off screen and the reader lost
 * the list they were working through. Two things fixed that without hiding
 * anything behind a second click:
 *
 * - The prose sits in two columns from `lg` up. The card is ~950px wide and
 *   the blocks inside it are short; one column left three quarters of the
 *   width empty and paid for it in height.
 * - The example pages are a chip grid rather than a list. One path per
 *   full-width row spent 800px of width to buy 36px of height, 25 times
 *   over. Three columns of ~300px chips render the same 25 pages in about a
 *   quarter of the space, still all visible, still all links.
 *
 * Together those bring a fully expanded card from ~1,200px to ~600px at
 * laptop width - it fits, and the issue below it stays on screen.
 *
 * One breakpoint gets a third measure. At 390px the grid has one column and
 * nothing to trade width for, so 25 chips are 25 rows again; there the list
 * caps at six with a control to show the rest. The cap is scoped to that
 * case alone - from `sm` up every page is visible with no second click,
 * because from `sm` up the grid can afford them.
 */
const MOBILE_CHIP_CAP = 6;

export function IssueCard({ issue, expanded, onToggle, onRescan, rescanPending }: Props) {
  const reportPath = useReportPath();
  const [showAllOnMobile, setShowAllOnMobile] = useState(false);
  const cappedOnMobile = !showAllOnMobile && issue.examplePages.length > MOBILE_CHIP_CAP;

  return (
    <div className="border border-slate-200 bg-white rounded-xl shadow-sm shadow-slate-100/50">
      {/* Sticky while open so the metric name and count stay visible as you
          read down the body. This is why the card cannot use overflow-hidden
          for its corners - an overflow-hidden ancestor clips a sticky child -
          so the button rounds its own corners instead. */}
      <button
        onClick={onToggle}
        className={`w-full flex items-center justify-between gap-3 p-4 text-left hover:bg-slate-50 transition-colors ${
          expanded ? 'sticky top-0 z-10 bg-white rounded-t-xl' : 'rounded-xl'
        }`}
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
          {/* Diagnosis on the left, provenance and actions on the right. The
              split is by kind, not by length: what is wrong and how to fix it
              are one thought and stay together. */}
          <div className="px-4 py-3 grid grid-cols-1 lg:grid-cols-2 gap-x-6 gap-y-3">
            <dl className="space-y-3 min-w-0">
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
            </dl>

            <div className="space-y-3 min-w-0">
              {hasEvidenceLine(issue) && (
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    How we counted
                  </div>
                  <div className="text-sm text-slate-600 mt-1">{formatEvidenceLine(issue)}</div>
                </div>
              )}
              <div className="flex flex-wrap items-center gap-3">
                <LearnMore metricKey={issue.metric} className="mt-0" />
                {onRescan && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={rescanPending}
                    onClick={(e) => {
                      e.stopPropagation();
                      onRescan(issue.examplePages.map((p) => p.url));
                    }}
                  >
                    {rescanPending ? 'Starting…' : formatRescanLabel(issue)}
                  </Button>
                )}
              </div>
            </div>
          </div>

          {issue.examplePages.length > 0 && (
            <div className="border-t border-slate-100 px-4 py-3">
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">
                {formatExamplesHeading(issue)}
              </div>
              <ul className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-x-4 gap-y-0.5">
                {issue.examplePages.map((p, index) => {
                  const full = toDisplayPath(p.url);
                  // Hidden by breakpoint rather than by slicing the array:
                  // the chip stays in the DOM, so widening the window reveals
                  // it with no state to reconcile.
                  const hiddenOnMobile = cappedOnMobile && index >= MOBILE_CHIP_CAP;
                  return (
                    <li
                      key={p.reportId}
                      className={`min-w-0 ${hiddenOnMobile ? 'hidden sm:block' : ''}`}
                    >
                      <Link
                        href={reportPath(p.reportId)}
                        // The untruncated path lives on the title: two pages
                        // under the same section can collapse to the same
                        // label, and the chip must not be the only way to
                        // tell them apart.
                        title={full}
                        className="flex items-center gap-2 rounded-md px-2 py-1.5 max-md:min-h-11 -mx-2 text-sm hover:bg-slate-50 transition-colors"
                      >
                        <SeverityDot severity={p.severity} />
                        <span className="truncate text-blue-700">{formatExamplePath(p.url)}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
              {cappedOnMobile && (
                <button
                  className="sm:hidden mt-2 min-h-11 text-sm font-medium text-blue-700 hover:text-blue-800"
                  onClick={() => setShowAllOnMobile(true)}
                >
                  Show all {issue.examplePages.length} pages
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
