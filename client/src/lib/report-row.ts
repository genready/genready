import { isReportFinished } from '@/lib/report-prefetch';
import { reportRowLabel } from '@/lib/sidebar-report-label';
import type { AnalysisReport } from '@shared/schemas/reports';

/** The columns of a report that a list needs. */
export type ReportRow = Pick<AnalysisReport, 'id' | 'url' | 'status' | 'finalScores' | 'createdAt'>;

export function overallScore({
  status,
  finalScores,
}: Pick<ReportRow, 'status' | 'finalScores'>): number | null {
  if (status !== 'complete') return null;
  const scores = finalScores as { overall?: unknown; overall_score?: unknown } | null;
  // An old report has the second name.
  const score = scores?.overall ?? scores?.overall_score;
  return typeof score === 'number' ? Math.round(score) : null;
}

export function isRunning(report: Pick<ReportRow, 'status'>): boolean {
  return !isReportFinished(report);
}

/** The day of a finished scan, or what the scan does now. */
export function reportState(
  report: Pick<ReportRow, 'status' | 'createdAt'>,
  day: Intl.DateTimeFormatOptions = { dateStyle: 'medium' },
): string {
  if (report.status === 'failed') return 'Failed';
  if (report.status === 'cancelled') return 'Cancelled';
  if (isRunning(report)) return 'Scanning';
  if (!report.createdAt) return '';
  return new Date(report.createdAt).toLocaleDateString('en-US', day);
}

/** The address without https:// and www: "example.com/pricing". */
export function reportName(url: string): string {
  const { path, domain } = reportRowLabel(url);
  return `${domain}${path ?? ''}`;
}
