import { describe, expect, it, vi } from 'vitest';
import { AI_ENGINES } from '@shared/aiTracking';
import type { EngineWeek, WeekView } from '@shared/aiVisibilityTypes';
import { summarizeFindings, type SummaryRow } from '../services/findings/summary';
import { periodShare, reportPeriods, verifiedFixes } from './clientReport';

// periodShare is pure. The module that holds it imports the database, which a unit test has not.
vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../storage', () => ({ storage: {} }));

function week(
  weekStart: string,
  answers: number,
  mentionedPct: number | null,
  extra: Partial<WeekView> = {},
  engines: Partial<Record<(typeof AI_ENGINES)[number], [number, number | null]>> = {},
): WeekView {
  return {
    weekStart,
    answers,
    mentionedPct,
    citedPct: null,
    lowPct: null,
    highPct: null,
    runDays: 3,
    engines: AI_ENGINES.map((engine): EngineWeek => ({
      engine,
      answers: engines[engine]?.[0] ?? 0,
      mentionedPct: engines[engine]?.[1] ?? null,
      citedPct: null,
      aioPresentPct: null,
    })),
    branded: null,
    ...extra,
  };
}

describe('periodShare', () => {
  it('weights the weeks by their answers (100 at 20 and 300 at 40 give 35)', () => {
    const share = periodShare([
      week('2026-12-07', 100, 20, { lowPct: 10, highPct: 30 }, { chatgpt: [100, 10] }),
      week(
        '2026-12-14',
        300,
        40,
        { lowPct: 25, highPct: 55 },
        { chatgpt: [100, 30], gemini: [50, 60] },
      ),
    ]);
    expect(share.mentionedPct).toBe(35);
    expect(share.lowPct).toBe(10);
    expect(share.highPct).toBe(55);
    // chatgpt: (100 * 10 + 100 * 30) / 200 = 20. gemini: 60. The others have no answer.
    expect(share.engines.map((e) => e.engine)).toEqual([...AI_ENGINES]);
    expect(share.engines.find((e) => e.engine === 'chatgpt')?.mentionedPct).toBe(20);
    expect(share.engines.find((e) => e.engine === 'gemini')?.mentionedPct).toBe(60);
    expect(share.engines.find((e) => e.engine === 'aimode')?.mentionedPct).toBeNull();
  });

  it('is null when the weeks have 0 answers', () => {
    for (const weeks of [[], [week('2026-12-07', 0, null)]]) {
      const share = periodShare(weeks);
      expect(share.mentionedPct).toBeNull();
      expect(share.lowPct).toBeNull();
      expect(share.highPct).toBeNull();
      expect(share.engines.map((e) => e.mentionedPct)).toEqual(AI_ENGINES.map(() => null));
    }
  });

  it('skips a week with 0 answers and a week without low and high values', () => {
    const share = periodShare([
      week('2026-12-07', 0, null),
      week('2026-12-14', 10, 50, { lowPct: null, highPct: null }),
      week('2026-12-21', 10, 10, { lowPct: 5, highPct: 15 }),
    ]);
    expect(share.mentionedPct).toBe(30);
    expect(share.lowPct).toBe(5);
    expect(share.highPct).toBe(15);
  });
});

describe('reportPeriods', () => {
  it('has the 4 weeks to this week, the 4 weeks before them and today as the last day', () => {
    // Wednesday 2026-12-23: this week starts on Monday 2026-12-21.
    const p = reportPeriods(new Date('2026-12-23T10:00:00Z'));
    expect(p.thisWeek).toBe('2026-12-21');
    expect(p.periodStart).toBe('2026-11-30');
    expect(p.previousStart).toBe('2026-11-02');
    expect(p.periodEnd).toBe('2026-12-23');
  });
});

describe('verifiedFixes', () => {
  const NOW = new Date('2026-12-23T10:00:00Z');
  const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000);
  const row = (
    id: string,
    status: string,
    checked: Date | null,
    extra: Partial<SummaryRow> = {},
  ): SummaryRow => ({
    id,
    ruleId: 'content.filler.high',
    status,
    primaryUrl: null,
    lastVerifiedAt: checked,
    regressedAt: null,
    ...extra,
  });

  it('lists a finding that is verified now and was checked in the window', () => {
    const fixes = verifiedFixes(
      [row('a', 'verified', ago(3), { primaryUrl: 'https://x.test/p' })],
      NOW,
    );
    expect(fixes).toEqual([
      {
        ruleId: 'content.filler.high',
        label: expect.any(String),
        primaryUrl: 'https://x.test/p',
        date: ago(3).toISOString().slice(0, 10),
      },
    ]);
  });

  it.each(['open', 'fixed_pending', 'regressed', 'ignored'])(
    'leaves out a %s finding whose old check time is inside the window',
    (status) => {
      expect(verifiedFixes([row('a', status, ago(3))], NOW)).toEqual([]);
    },
  );

  it('leaves out a verified finding checked before the window, or never', () => {
    expect(verifiedFixes([row('a', 'verified', ago(29)), row('c', 'verified', null)], NOW)).toEqual(
      [],
    );
  });

  it('orders by day', () => {
    const fixes = verifiedFixes(
      [row('b', 'verified', ago(1)), row('a', 'verified', ago(27)), row('c', 'verified', ago(5))],
      NOW,
    );
    expect(fixes.map((f) => f.date)).toEqual(
      [ago(27), ago(5), ago(1)].map((d) => d.toISOString().slice(0, 10)),
    );
  });

  it('does not depend on how many regressions there are (no cap)', () => {
    const rows = Array.from({ length: 30 }, (_, i) => row(`r${i}`, 'regressed', ago(3)));
    expect(verifiedFixes([...rows, row('ok', 'verified', ago(2))], NOW)).toHaveLength(1);
  });

  // The same 28 days as the portal number, on any weekday (the visibility periods are week-aligned).
  it.each([0, 1, 2, 3, 4, 5, 6])(
    'a fix 25 days ago counts in the PDF and in the portal number on weekday offset %i',
    (offset) => {
      const now = new Date(NOW.getTime() + offset * 86_400_000);
      const rows = [
        row('in', 'verified', new Date(now.getTime() - 25 * 86_400_000)),
        row('out', 'verified', new Date(now.getTime() - 29 * 86_400_000)),
      ];
      expect(verifiedFixes(rows, now)).toHaveLength(1);
      expect(summarizeFindings(rows, now).verifiedInPeriod).toBe(1);
    },
  );
});
