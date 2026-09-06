import { isCheckError, type AgentStandardsResult, type CheckError } from '@shared/siteChecks';
import { Check, X } from 'lucide-react';

export function AgentStandardsCard({
  check,
}: {
  check: AgentStandardsResult | CheckError | undefined;
}) {
  return (
    <div className="border-0 shadow-lg shadow-slate-200/50 rounded-2xl overflow-hidden bg-white p-5 sm:p-6">
      <h3 className="font-semibold text-slate-900">Agent standards</h3>
      {!check && (
        <p className="text-sm text-slate-500 mt-2">Run a new analysis to get this check.</p>
      )}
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
              <li key={s.key} className="flex items-center gap-2 text-sm">
                {/* Same two icons the report uses, so a standard reads the
                    same on either page. */}
                {s.detected ? (
                  <Check
                    className="h-4 w-4 text-emerald-600 shrink-0"
                    strokeWidth={2.5}
                    aria-hidden
                  />
                ) : (
                  <X className="h-4 w-4 text-red-600 shrink-0" strokeWidth={2.5} aria-hidden />
                )}
                <span className="text-slate-900">{s.label}</span>
                <span className="sr-only">{s.detected ? 'Detected' : 'Not detected'}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
