import {
  isCheckError,
  type AgentStandardEntry,
  type AgentStandardsResult,
  type CheckError,
} from '@shared/siteChecks';
import { mdCoverageSummary, MD_REASON_SHORT } from '@shared/content/markdownForAgents';
import { Check, X } from 'lucide-react';
import { MissingCheck } from '@/components/missing-check';

function MoreLine({ total, shown }: { total: number; shown: number }) {
  return total > shown ? <li className="text-slate-500">and {total - shown} more</li> : null;
}

function MarkdownCoverageBlock({
  entry,
  readOnly,
}: {
  entry: AgentStandardEntry;
  readOnly: boolean;
}) {
  const c = entry.coverage!;
  return (
    <div className="ml-6 mt-1 space-y-1 text-xs text-slate-600" data-testid="markdown-coverage">
      {mdCoverageSummary(c).map((line) => (
        <p key={line}>{line}</p>
      ))}
      {!readOnly && entry.fix && <p className="text-slate-700">{entry.fix}</p>}
      {(c.failingPagesTotal > 0 || c.varyMissingTotal > 0) && (
        <details>
          <summary className="cursor-pointer font-medium text-slate-700">Show the pages</summary>
          {c.failingPages.length > 0 && (
            <ul className="mt-1 space-y-0.5">
              {c.failingPages.map((p) => (
                <li key={p.url} className="break-all">
                  {p.url}
                  {p.reason && (
                    <span className="text-slate-500"> - {MD_REASON_SHORT[p.reason]}</span>
                  )}
                </li>
              ))}
              <MoreLine total={c.failingPagesTotal} shown={c.failingPages.length} />
            </ul>
          )}
          {c.varyMissingPages.length > 0 && (
            <>
              <p className="mt-2 font-medium text-slate-700">Pages without Vary: Accept</p>
              <ul className="space-y-0.5">
                {c.varyMissingPages.map((u) => (
                  <li key={u} className="break-all">
                    {u}
                  </li>
                ))}
                <MoreLine total={c.varyMissingTotal} shown={c.varyMissingPages.length} />
              </ul>
            </>
          )}
        </details>
      )}
    </div>
  );
}

export function AgentStandardsCard({
  check,
  readOnly = false,
}: {
  check: AgentStandardsResult | CheckError | undefined;
  /** A reader of a shared report: no fix text, which speaks to the owner. */
  readOnly?: boolean;
}) {
  return (
    <div className="border-0 shadow-lg shadow-slate-200/50 rounded-xl overflow-hidden bg-white p-5 sm:p-6">
      <h3 className="font-semibold text-slate-900">Agent standards</h3>
      {!check && <MissingCheck readOnly={readOnly} className="mt-2" />}
      {check && isCheckError(check) && (
        <p className="text-sm text-slate-500 mt-2">Check could not be completed on this run.</p>
      )}
      {check && !isCheckError(check) && (
        <div className="mt-2">
          <div className="text-sm text-slate-700 mb-2">
            <span className="font-semibold">{check.detectedCount}</span> of {check.totalCount}{' '}
            emerging standards detected
          </div>
          <ul className="grid grid-cols-1 gap-1">
            {check.standards.map((s) => (
              <li key={s.key} className="text-sm">
                <div className="flex items-center gap-2">
                  {/* Same two icons the report uses, so a standard reads the
                      same on either page. */}
                  {s.detected ? (
                    <Check
                      className="h-4 w-4 text-emerald-700 shrink-0"
                      strokeWidth={2.5}
                      aria-hidden
                    />
                  ) : (
                    <X className="h-4 w-4 text-red-600 shrink-0" strokeWidth={2.5} aria-hidden />
                  )}
                  <span className="text-slate-900">{s.label}</span>
                  <span className="sr-only">{s.detected ? 'Detected' : 'Not detected'}</span>
                </div>
                {s.coverage && <MarkdownCoverageBlock entry={s} readOnly={readOnly} />}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
