/** A site check that the report does not have: the scan is older than the check. */
export function MissingCheck({ readOnly, className }: { readOnly: boolean; className: string }) {
  return (
    <p className={`text-sm text-slate-500 ${className}`}>
      {readOnly
        ? 'This report does not have this check.'
        : 'Scan the site again to get this check.'}
    </p>
  );
}
