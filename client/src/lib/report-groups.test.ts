import { describe, expect, it } from 'vitest';
import type { AnalysisReport } from '@shared/schemas/reports';
import { DATE_GROUP_LABELS, groupReportsByDate } from './report-groups';

// Local time, as the reader sees it: Monday 28 December 2026, 15:00.
const NOW = new Date(2026, 11, 28, 15);
const report = (id: string, createdAt: Date | string | null) =>
  ({ id, createdAt }) as unknown as AnalysisReport;
const at = (month: number, day: number, hour = 12) => new Date(2026, month - 1, day, hour);
const groups = (reports: AnalysisReport[]) =>
  groupReportsByDate(reports, NOW).map(({ group, reports: list }) => [
    group,
    list.map((r) => r.id),
  ]);

describe('groupReportsByDate', () => {
  it.each([
    ['today', at(12, 28, 0)],
    ['today', at(12, 28, 23)],
    ['yesterday', at(12, 27, 23)],
    ['yesterday', at(12, 27, 0)],
    ['week', at(12, 26, 23)],
    ['week', at(12, 21, 0)],
    ['month', at(12, 20, 23)],
    ['month', at(11, 28, 0)],
    ['older', at(11, 27, 23)],
    ['older', null],
  ])('%s: %s', (group, date) => {
    expect(groups([report('a', date)])).toEqual([[group, ['a']]]);
  });

  it('starts with the newest group, keeps the order in it and leaves out an empty group', () => {
    const list = [
      report('old', at(3, 1)),
      report('b', at(12, 28, 9)),
      report('c', at(12, 28, 8).toISOString()),
      report('y', at(12, 27)),
    ];
    expect(groups(list)).toEqual([
      ['today', ['b', 'c']],
      ['yesterday', ['y']],
      ['older', ['old']],
    ]);
    expect(groups([])).toEqual([]);
  });

  it('has a label for each group', () => {
    expect(Object.values(DATE_GROUP_LABELS)).toEqual([
      'Today',
      'Yesterday',
      'Last 7 days',
      'Last 30 days',
      'Older',
    ]);
  });
});
