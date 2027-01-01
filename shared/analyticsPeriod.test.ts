import { describe, expect, it } from 'vitest';
import { PERIODS, bucketFor, daysBefore, daysOf, groupDays } from './analyticsPeriod';

const NOW = Date.parse('2027-01-01T12:00:00Z');
const days = (query: Record<string, unknown>) => daysOf(query, NOW);

describe('daysOf', () => {
  it.each([
    ['today', '2027-01-01', '2027-01-01'],
    ['yesterday', '2026-12-31', '2026-12-31'],
    ['7d', '2026-12-26', '2027-01-01'],
    ['30d', '2026-12-03', '2027-01-01'],
    ['90d', '2026-10-04', '2027-01-01'],
    ['month', '2027-01-01', '2027-01-01'],
    ['last_month', '2026-12-01', '2026-12-31'],
    ['12m', '2026-01-02', '2027-01-01'],
    ['all', null, '2027-01-01'],
  ])('%s is from %s to %s, both included (UTC)', (range, from, to) => {
    expect(days({ range })).toEqual({ from, to });
  });

  it('is 30 days without a choice', () => {
    expect(days({})).toEqual(days({ range: '30d' }));
  });

  it('takes dates of its own, and none after today', () => {
    const own = (from: string, to: string) => days({ range: 'custom', from, to });
    expect(own('2026-12-01', '2026-12-05')).toEqual({ from: '2026-12-01', to: '2026-12-05' });
    expect(own('2026-12-01', '2027-02-01')).toEqual({ from: '2026-12-01', to: '2027-01-01' });
    for (const [from, to] of [
      ['2026-12-05', '2026-12-01'],
      ['2027-01-02', '2027-01-03'],
      ['2026-13-40', '2026-12-01'],
      ['x', '2026-12-01'],
    ])
      expect(own(from, to)).toBeNull();
    expect(days({ range: 'custom' })).toBeNull();
  });

  it('refuses a period that it does not know', () => {
    for (const range of ['8d', 'toString', ['7d']]) expect(days({ range })).toBeNull();
  });

  it('knows each period of the menu', () => {
    for (const { id } of PERIODS)
      expect(days({ range: id, from: '2026-12-01', to: '2026-12-02' })).not.toBeNull();
  });
});

describe('daysBefore', () => {
  it('has the same number of days, directly before', () => {
    expect(daysBefore({ from: '2026-12-26', to: '2027-01-01' })).toEqual({
      from: '2026-12-19',
      to: '2026-12-25',
    });
    expect(daysBefore({ from: null, to: '2027-01-01' })).toBeNull();
  });
});

describe('the columns of a chart', () => {
  it('are days, weeks or months, so that there are never more than 62', () => {
    expect(bucketFor('2026-12-03', '2027-01-01')).toBe('day');
    expect(bucketFor('2026-10-04', '2027-01-01')).toBe('week');
    expect(bucketFor('2026-01-02', '2027-01-01')).toBe('week');
    expect(bucketFor('2025-01-01', '2027-01-01')).toBe('month');
  });

  const rows = [
    { date: '2026-12-29', a: 1, b: 2 },
    { date: '2026-12-31', a: 3, b: 0 },
  ];

  it('have a column with 0 for a day without a row', () => {
    expect(groupDays(rows, ['a', 'b'], '2026-12-29', '2027-01-01', 'day')).toEqual([
      { date: '2026-12-29', a: 1, b: 2 },
      { date: '2026-12-30', a: 0, b: 0 },
      { date: '2026-12-31', a: 3, b: 0 },
      { date: '2027-01-01', a: 0, b: 0 },
    ]);
  });

  it('add up the days of a week (Monday) and of a month', () => {
    expect(groupDays(rows, ['a', 'b'], '2026-12-22', '2027-01-04', 'week')).toEqual([
      { date: '2026-12-21', a: 0, b: 0 },
      { date: '2026-12-28', a: 4, b: 2 },
      { date: '2027-01-04', a: 0, b: 0 },
    ]);
    expect(groupDays(rows, ['a'], '2026-11-30', '2027-01-01', 'month')).toEqual([
      { date: '2026-11-01', a: 0 },
      { date: '2026-12-01', a: 4 },
      { date: '2027-01-01', a: 0 },
    ]);
  });
});
