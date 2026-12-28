import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import type { AnalysisReport } from '@shared/schemas/reports';

const MY_REPORTS_KEY = ['/api/my-reports'];
/** The start of the key of each cached list of reports (components/report-list.tsx). */
export const REPORT_LISTS_KEY = [...MY_REPORTS_KEY, 'list'];

export interface ReportsPage {
  reports: AnalysisReport[];
  total: number;
}

type ReportPages = InfiniteData<ReportsPage>;

function withoutReport(data: ReportPages | undefined, id: string): ReportPages | undefined {
  if (!data?.pages.some(({ reports }) => reports.some((report) => report.id === id))) return data;
  return {
    ...data,
    // The next page starts after the loaded reports, so the total has to go down too.
    pages: data.pages.map(({ reports, total }) => ({
      reports: reports.filter((report) => report.id !== id),
      total: total - 1,
    })),
  };
}

/**
 * Takes a deleted report out of the cached lists at once, and loads them again.
 * A page that loads at this moment can still have the report, so it stops first.
 */
export async function forgetReport(queryClient: QueryClient, id: string): Promise<void> {
  await queryClient.cancelQueries({ queryKey: MY_REPORTS_KEY });
  queryClient.setQueriesData<ReportPages>({ queryKey: REPORT_LISTS_KEY }, (data) =>
    withoutReport(data, id),
  );
  await queryClient.invalidateQueries({ queryKey: MY_REPORTS_KEY });
}
