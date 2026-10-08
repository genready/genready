/**
 * What GET /api/v1/reports/:id answers for a report that is not complete.
 *
 * A finished report with no result is an error, not "still running": a 202
 * told polling clients to keep waiting for a report that never comes.
 * Internal stages (fetching, rendering, processing) all read as "analyzing",
 * the only in-progress value besides "queued" that the API documents.
 */
export type ReportOutcome =
  | { kind: 'complete' }
  | { kind: 'pending'; status: 'queued' | 'analyzing' }
  | {
      kind: 'ended';
      code: 'ANALYSIS_FAILED' | 'ANALYSIS_CANCELLED';
      status: 'failed' | 'cancelled';
      message: string;
    };

export function reportOutcome(report: {
  status: string;
  errorMessage?: string | null;
}): ReportOutcome {
  switch (report.status) {
    case 'complete':
      return { kind: 'complete' };
    case 'failed':
    case 'error':
      return {
        kind: 'ended',
        code: 'ANALYSIS_FAILED',
        status: 'failed',
        // The stored message carries a markdown "What you can try" list after
        // a blank line; the API message is the first paragraph.
        message: (report.errorMessage || 'Analysis failed').split('\n\n')[0],
      };
    case 'cancelled':
      return {
        kind: 'ended',
        code: 'ANALYSIS_CANCELLED',
        status: 'cancelled',
        message: 'This analysis was cancelled.',
      };
    case 'queued':
      return { kind: 'pending', status: 'queued' };
    default:
      return { kind: 'pending', status: 'analyzing' };
  }
}
