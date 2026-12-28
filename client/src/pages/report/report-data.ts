import type { ReportScores } from '@/hooks/use-report-scores';
import type { ReportSectionId } from '@shared/reportSections';
import type { AnalysisReport } from '@shared/schemas/reports';

/** What every tab of a page report needs. */
export interface ReportView {
  jobId: string;
  report: AnalysisReport;
  scores: ReportScores;
  locked: ReadonlySet<ReportSectionId>;
  /** False when the account of the report has a free plan, or there is none. */
  ownerPaid: boolean | undefined;
  isAuthenticated: boolean;
  /**
   * A reader without an account in a self-hosted copy. The server only shows
   * them the report: no scan, no screenshot and no download.
   */
  readOnly: boolean;
}

/** The checks of the scan. The column has no type, and an old report misses fields. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function checksOf(report: AnalysisReport): Record<string, any> {
  return report.deterministicData ?? {};
}

export function metaOf(report: AnalysisReport): {
  locked?: ReportSectionId[];
  ownerPaid?: boolean;
} {
  return (report as { meta?: ReturnType<typeof metaOf> }).meta ?? {};
}
