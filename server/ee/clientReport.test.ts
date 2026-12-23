import { describe, expect, it, vi } from 'vitest';
import { AI_ENGINES } from '@shared/aiTracking';
import type { EngineWeek, WeekView } from '@shared/aiVisibilityTypes';
import type { SiteAuditSummary } from '@shared/ee/auditSummary';
import { summarizeFindings, type SummaryRow } from '../services/findings/summary';
import { summarizeAudit, type AuditRow } from './auditSummary';
import { auditTotals, periodShare, reportPeriods } from './clientReport';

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

describe('auditTotals', () => {
  const audit = (over: Partial<SiteAuditSummary> = {}): SiteAuditSummary => ({
    ...summarizeAudit([], null, { score: null, at: null }, new Date('2026-12-23T10:00:00Z')),
    ...over,
  });

  it('is null and 0 for no site', () => {
    expect(auditTotals([])).toEqual({
      score: { current: null, change: null, comparedSites: 0, scoredSites: 0 },
      openIssues: 0,
      fixes: 0,
    });
  });

  it('averages the scores of the sites that have one, and rounds', () => {
    const t = auditTotals([
      audit({ score: 70 }),
      audit({ score: 75 }),
      audit({ score: null }), // no scan: not in the average
    ]);
    expect(t.score.current).toBe(73); // 72.5
    expect(t.score).toEqual({ current: 73, change: null, comparedSites: 0, scoredSites: 2 });
  });

  it('gives the change of the means when every site has an earlier score', () => {
    const both = auditTotals([
      audit({ score: 80, scoreThen: 70 }),
      audit({ score: 60, scoreThen: 50 }),
      audit({ score: null }),
    ]);
    expect(both.score).toEqual({ current: 70, change: 10, comparedSites: 2, scoredSites: 2 });
  });

  it('compares like for like: a new site does not move the change', () => {
    // One site went 70 to 80, a new site scores 60. The change is 10, not 5.
    const mixed = auditTotals([audit({ score: 80, scoreThen: 70 }), audit({ score: 60 })]);
    expect(mixed.score).toEqual({ current: 70, change: 10, comparedSites: 1, scoredSites: 2 });
  });

  it('has no change when no site has an earlier score', () => {
    expect(auditTotals([audit({ score: 60 }), audit({ score: 90 })]).score).toEqual({
      current: 75,
      change: null,
      comparedSites: 0,
      scoredSites: 2,
    });
    // An earlier score without a score now is not compared.
    expect(auditTotals([audit({ score: null, scoreThen: 50 })]).score.comparedSites).toBe(0);
  });

  it('gives a negative change for a fall and 0 for no change', () => {
    expect(
      auditTotals([audit({ score: 60, scoreThen: 70 }), audit({ score: 50, scoreThen: 58 })]).score,
    ).toEqual({ current: 55, change: -9, comparedSites: 2, scoredSites: 2 });
    expect(auditTotals([audit({ score: 60, scoreThen: 60 })]).score.change).toBe(0);
  });

  it('adds the open issues and the fixes of the period over the sites', () => {
    const t = auditTotals([
      audit({ open: 4, fixedInPeriodTotal: 2 }),
      audit({ open: 0, fixedInPeriodTotal: 3 }),
    ]);
    expect(t.openIssues).toBe(4);
    expect(t.fixes).toBe(5);
  });
});

describe('the fix window of the PDF', () => {
  const NOW = new Date('2026-12-23T10:00:00Z');
  const row = (id: string, status: string, checked: Date | null): AuditRow & SummaryRow => ({
    id,
    ruleId: 'content.filler.high',
    status,
    primaryUrl: null,
    severity: 'medium',
    category: 'content',
    firstSeenAt: new Date('2026-11-01T00:00:00Z'),
    lastVerifiedAt: checked,
    regressedAt: null,
    scopeLevel: 'page',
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
      expect(summarizeAudit(rows, null, { score: null, at: null }, now).fixedInPeriodTotal).toBe(1);
      expect(summarizeFindings(rows, now).verifiedInPeriod).toBe(1);
    },
  );
});
