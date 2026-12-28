/**
 * Label for the scan button in the head of a site page, or null to hide it.
 *
 * While the run waits for the user to pick sections, nothing runs yet and the
 * curation panel below owns the "Start analysis" action. A second primary
 * button there said "Running…" and contradicted it, so the bar hides it.
 */
export function siteRunActionLabel(
  status: string | null | undefined,
  starting: boolean,
): string | null {
  if (starting) return 'Starting…';
  switch (status) {
    case 'awaiting_curation':
      return null;
    case 'discovering':
      return 'Finding pages…';
    case 'queued':
    case 'analyzing':
      return 'Running…';
    case 'paused':
      return 'Paused';
    case 'complete':
      return 'Scan again';
    default:
      return 'Run a site scan';
  }
}
