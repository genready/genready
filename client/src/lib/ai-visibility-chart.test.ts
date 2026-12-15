import { describe, expect, it } from 'vitest';
import type { WeekView } from '@shared/aiVisibilityTypes';
import {
  chartEvents,
  chartRows,
  chartSummary,
  isoDayOf,
  percentTop,
  timeDomain,
} from './ai-visibility-chart';

const week = (weekStart: string, mentionedPct: number | null = 30): WeekView => ({
  weekStart,
  answers: 10,
  mentionedPct,
  citedPct: 10,
  lowPct: mentionedPct === null ? null : mentionedPct - 5,
  highPct: mentionedPct === null ? null : mentionedPct + 5,
  runDays: 3,
  engines: [],
  branded: null,
});
const events = chartEvents({
  markers: [{ date: '2026-11-20', fixes: [{ findingId: 'f', ruleId: 'r', primaryUrl: null }] }],
  promptChanges: ['2026-11-04'],
});

describe('the chart data', () => {
  it('events are in the order of their days', () => {
    expect(events.map((e) => [e.kind, e.day])).toEqual([
      ['prompts', '2026-11-04'],
      ['fix', '2026-11-20'],
    ]);
  });

  it('a week without data gets an empty row, and an event is in its week', () => {
    const rows = chartRows([week('2026-11-02'), week('2026-11-16')], events);
    expect(rows.map((r) => [isoDayOf(r.time), r.named, r.events.length])).toEqual([
      ['2026-11-02', 30, 1],
      ['2026-11-09', null, 0],
      ['2026-11-16', 30, 1],
    ]);
    expect(rows[0].band).toEqual([25, 35]);
    expect(chartRows([], events)).toEqual([]);
  });

  it('the axis reaches an event after the last Monday, and one week has room', () => {
    const rows = chartRows([week('2026-11-02'), week('2026-11-16')], events);
    expect(timeDomain(rows, events).map(isoDayOf)).toEqual(['2026-11-02', '2026-11-20']);
    const [min, max] = timeDomain(rows.slice(0, 1), []);
    expect(min).toBeLessThan(max);
  });

  it('the percent axis has whole steps and ends at 100', () => {
    const topOf = (pct: number) => percentTop(chartRows([week('2026-11-02', pct)], []));
    expect([topOf(0), topOf(36), topOf(99)]).toEqual([20, 60, 100]);
  });

  it('the summary names the newest week and the events', () => {
    expect(chartSummary([week('2026-11-02'), week('2026-11-16', null)], events)).toBe(
      'Share of AI answers that name or cite the site, for 2 weeks. Week of 16 Nov 2026: named in -, cited in 10%. Fixes verified on 1 day. Prompts changed on 1 day.',
    );
  });
});
