import { isCheckError, type SchemaConsistencyResult, type CheckError } from '@shared/siteChecks';
import { MissingCheck } from '@/components/missing-check';

export function SchemaConsistencyCard({
  check,
  readOnly = false,
}: {
  check: SchemaConsistencyResult | CheckError | undefined;
  readOnly?: boolean;
}) {
  return (
    <div className="border-0 shadow-lg shadow-slate-200/50 rounded-xl overflow-hidden bg-white p-5 sm:p-6">
      <h3 className="font-semibold text-slate-900">Schema consistency</h3>
      {!check && <MissingCheck readOnly={readOnly} className="mt-2" />}
      {check && isCheckError(check) && (
        <p className="text-sm text-slate-500 mt-2">Check could not be completed on this run.</p>
      )}
      {check && !isCheckError(check) && check.gaps.length === 0 && (
        <p className="text-sm text-emerald-700 mt-2">
          Every page type carries its expected schema. No template gaps found.
        </p>
      )}
      {check && !isCheckError(check) && check.gaps.length > 0 && (
        <ul className="mt-2 space-y-2">
          {check.gaps.map((gap) => (
            <li key={`${gap.pageType}-${gap.expectedType}`} className="text-sm">
              <span className="font-medium text-slate-900">
                {gap.missingCount} of {gap.withCount + gap.missingCount}
              </span>{' '}
              <span className="text-slate-700">
                {gap.pageType.replace('_', ' ')} pages are missing{' '}
                <span className="font-mono text-xs">{gap.expectedType}</span> schema - likely a
                template gap.
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
