import { isCheckError, type LlmsTxtCoverageResult, type CheckError } from '@shared/siteChecks';
import { MissingCheck } from '@/components/missing-check';

const GRADE_LABEL: Record<string, string> = {
  malformed: 'Does not follow the spec',
  conformant: 'Follows the spec',
  exemplary: 'Follows the spec, links to markdown',
};

const GRADE_CLASS: Record<string, string> = {
  malformed: 'text-red-700',
  conformant: 'text-emerald-700',
  exemplary: 'text-emerald-700',
};

/**
 * The spec allows an llms.txt at any subpath, so show where it was found
 * whenever that is somewhere other than the site root.
 */
function isSubpathSource(sourceUrl: string | undefined): boolean {
  if (!sourceUrl) return false;
  try {
    return new URL(sourceUrl).pathname !== '/llms.txt';
  } catch {
    return false;
  }
}

export function LlmsCoverageCard({
  check,
  readOnly = false,
}: {
  check: LlmsTxtCoverageResult | CheckError | undefined;
  /** A reader of a shared report: no advice to the owner of the file. */
  readOnly?: boolean;
}) {
  return (
    <div className="border-0 shadow-lg shadow-slate-200/50 rounded-xl overflow-hidden bg-white p-5 sm:p-6">
      <h3 className="font-semibold text-slate-900">llms.txt coverage</h3>
      {!check && <MissingCheck readOnly={readOnly} className="mt-2" />}
      {check && isCheckError(check) && (
        <p className="text-sm text-slate-500 mt-2">Check could not be completed on this run.</p>
      )}
      {check && !isCheckError(check) && !check.present && (
        <p className="text-sm text-slate-600 mt-2">
          No llms.txt found. Some coding agents and tools read this file. Google Search ignores it
          {readOnly ? '.' : ', so do this last.'}
        </p>
      )}
      {check && !isCheckError(check) && check.present && (
        <div className="mt-2 text-sm text-slate-700 space-y-1.5">
          {check.conformance && (
            <div className={GRADE_CLASS[check.conformance.level] ?? 'text-slate-700'}>
              {GRADE_LABEL[check.conformance.level] ?? check.conformance.level}
            </div>
          )}
          <div>
            {check.matchedCount} of {check.listedCount} listed URLs match live pages
            {typeof check.externalLinkCount === 'number' && check.externalLinkCount > 0
              ? ` (plus ${check.externalLinkCount} link${
                  check.externalLinkCount === 1 ? '' : 's'
                } to other sites)`
              : ''}
          </div>
          {isSubpathSource(check.sourceUrl) && (
            <div className="text-slate-500 text-xs">
              Found at <span className="font-mono break-all">{check.sourceUrl}</span>
            </div>
          )}
          {check.topPagesMissing.length > 0 && (
            <div className="text-amber-700">
              {check.topPagesMissing.length} top pages missing, e.g.{' '}
              <span className="font-mono text-xs break-all">{check.topPagesMissing[0]}</span>
            </div>
          )}
          {check.staleEntries.length > 0 && (
            <div className="text-amber-700">
              {check.staleEntries.length} listed pages no longer resolve
            </div>
          )}
          {!readOnly && check.conformance && check.conformance.findings.length > 0 && (
            <ul className="list-disc pl-5 space-y-1 text-slate-600">
              {check.conformance.findings.slice(0, 3).map((f) => (
                <li key={f.code}>{f.message}</li>
              ))}
            </ul>
          )}
          {check.discovery && !check.discovery.describedByLink && (
            <div className="text-slate-500 text-xs">
              No rel=&quot;describedby&quot; link, so a tool has to know the address of{' '}
              {readOnly ? 'the' : 'your'} llms.txt.
            </div>
          )}
          {check.fullVariantPresent && (
            <div className="text-slate-500 text-xs">
              llms-full.txt also present (a community convention, not part of the spec).
            </div>
          )}
          {check.status === 'pass' && (
            <div className="text-emerald-700">Coverage looks complete.</div>
          )}
        </div>
      )}
    </div>
  );
}
