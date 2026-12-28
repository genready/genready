import type { AnalysisReport } from '@shared/schemas/reports';

export type DateGroup = 'today' | 'yesterday' | 'week' | 'month' | 'older';

export const DATE_GROUP_LABELS: Record<DateGroup, string> = {
  today: 'Today',
  yesterday: 'Yesterday',
  week: 'Last 7 days',
  month: 'Last 30 days',
  older: 'Older',
};

/** How many days before today each group starts. The newest group comes first. */
const FIRST_DAY: readonly [DateGroup, number][] = [
  ['today', 0],
  ['yesterday', 1],
  ['week', 7],
  ['month', 30],
];

/** Midnight in the time zone of the reader, `days` before the day of `now`. */
function dayStart(now: Date, days: number): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - days);
}

function dateGroupOf(date: Date | string | null, now: Date): DateGroup {
  if (!date) return 'older';
  const time = new Date(date);
  return FIRST_DAY.find(([, days]) => time >= dayStart(now, days))?.[0] ?? 'older';
}

/** The reports by age, newest group first. A group without a report is left out. */
export function groupReportsByDate(
  reports: readonly AnalysisReport[],
  now: Date,
): { group: DateGroup; reports: AnalysisReport[] }[] {
  const dated = reports.map((report) => ({ report, group: dateGroupOf(report.createdAt, now) }));
  return (Object.keys(DATE_GROUP_LABELS) as DateGroup[])
    .map((group) => ({
      group,
      reports: dated.filter((d) => d.group === group).map((d) => d.report),
    }))
    .filter(({ reports: list }) => list.length > 0);
}
