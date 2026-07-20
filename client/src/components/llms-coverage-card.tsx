import { isCheckError, type LlmsTxtCoverageResult, type CheckError } from '@shared/siteChecks';

export function LlmsCoverageCard({
  check,
}: {
  check: LlmsTxtCoverageResult | CheckError | undefined;
}) {
  return (
    <div className="border border-gray-200 rounded-2xl bg-white p-5">
      <h3 className="font-semibold text-gray-900">llms.txt coverage</h3>
      {!check && (
        <p className="text-sm text-gray-500 mt-2">Run a new analysis to get this check.</p>
      )}
      {check && isCheckError(check) && (
        <p className="text-sm text-gray-500 mt-2">Check could not be completed on this run.</p>
      )}
      {check && !isCheckError(check) && !check.present && (
        <p className="text-sm text-red-700 mt-2">
          No llms.txt found. AI agents have no curated map of your site.
        </p>
      )}
      {check && !isCheckError(check) && check.present && (
        <div className="mt-2 text-sm text-gray-700 space-y-1.5">
          <div>
            {check.matchedCount} of {check.listedCount} listed URLs match live pages
            {check.fullVariantPresent ? ' (llms-full.txt also present)' : ''}
          </div>
          {check.topPagesMissing.length > 0 && (
            <div className="text-amber-700">
              {check.topPagesMissing.length} top pages missing, e.g.{' '}
              <span className="font-mono text-xs break-all">{check.topPagesMissing[0]}</span>
            </div>
          )}
          {check.staleEntries.length > 0 && (
            <div className="text-amber-700">{check.staleEntries.length} stale entries listed</div>
          )}
          {check.status === 'pass' && (
            <div className="text-emerald-700">Coverage looks complete.</div>
          )}
        </div>
      )}
    </div>
  );
}
