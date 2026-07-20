import { isCheckError, type AgentStandardsResult, type CheckError } from '@shared/siteChecks';
import { CheckCircle2, Circle } from 'lucide-react';

export function AgentStandardsCard({
  check,
}: {
  check: AgentStandardsResult | CheckError | undefined;
}) {
  return (
    <div className="border border-gray-200 rounded-2xl bg-white p-5">
      <h3 className="font-semibold text-gray-900">Agent standards</h3>
      {!check && (
        <p className="text-sm text-gray-500 mt-2">Run a new analysis to get this check.</p>
      )}
      {check && isCheckError(check) && (
        <p className="text-sm text-gray-500 mt-2">Check could not be completed on this run.</p>
      )}
      {check && !isCheckError(check) && (
        <div className="mt-2">
          <div className="text-sm text-gray-700 mb-2">
            <span className="font-semibold">{check.detectedCount}</span> of {check.totalCount}{' '}
            emerging standards detected
          </div>
          <ul className="grid grid-cols-1 gap-1">
            {check.standards.map((s) => (
              <li key={s.key} className="flex items-center gap-2 text-sm">
                {s.detected ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                ) : (
                  <Circle className="h-4 w-4 text-gray-300 shrink-0" />
                )}
                <span className={s.detected ? 'text-gray-900' : 'text-gray-500'}>{s.label}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
