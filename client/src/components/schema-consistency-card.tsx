import { isCheckError, type SchemaConsistencyResult, type CheckError } from '@shared/siteChecks';

export function SchemaConsistencyCard({
  check,
}: {
  check: SchemaConsistencyResult | CheckError | undefined;
}) {
  return (
    <div className="border border-gray-200 rounded-2xl bg-white p-5">
      <h3 className="font-semibold text-gray-900">Schema consistency</h3>
      {!check && (
        <p className="text-sm text-gray-500 mt-2">Run a new analysis to get this check.</p>
      )}
      {check && isCheckError(check) && (
        <p className="text-sm text-gray-500 mt-2">Check could not be completed on this run.</p>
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
              <span className="font-medium text-gray-900">
                {gap.missingCount} of {gap.withCount + gap.missingCount}
              </span>{' '}
              <span className="text-gray-700">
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
