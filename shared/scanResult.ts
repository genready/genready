/**
 * Whether the scan of a page gave a result, and how a site report says that
 * some pages have none.
 *
 * The state of the report decides, never its score: a page with a real 0 has a
 * result, and the empty report of a failed scan has none.
 */
export function hasScanResult(report: { status?: unknown } | null | undefined): boolean {
  return report?.status === 'complete';
}

/** For a site report, or null when every page has a result. */
export function unscannedPagesText(count: number | null | undefined): string | null {
  if (!count || count < 1) return null;
  return `${count} ${count === 1 ? 'page' : 'pages'} could not be scanned.`;
}

/** Why a site scan has no score, when not one of its pages gave a result. */
export const NO_PAGE_SCANNED_MESSAGE =
  'We could not scan any page of this website, so there is no score.';
