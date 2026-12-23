import { describe, expect, it, vi } from 'vitest';

vi.mock('../db', () => ({ db: {}, pool: {} }));

import { summarizeAudit, type AuditRow } from './auditSummary';

const NOW = new Date('2026-12-23T12:00:00Z');
const DAY = 86_400_000;
const daysAgo = (n: number) => new Date(NOW.getTime() - n * DAY);
const NO_THEN = { score: null, at: null };

const row = (over: Partial<AuditRow>): AuditRow => ({
  id: 'f1',
  ruleId: 'content.filler.high',
  status: 'open',
  severity: 'medium',
  category: 'content',
  firstSeenAt: daysAgo(10),
  lastVerifiedAt: null,
  regressedAt: null,
  ...over,
});

describe('summarizeAudit', () => {
  it('passes the score and the earlier score through', () => {
    const s = summarizeAudit([], 82, { score: 76, at: '2026-11-20' }, NOW);
    expect(s).toMatchObject({ score: 82, scoreThen: 76, scoreThenAt: '2026-11-20' });
  });

  it('gives zero counts and no lists for a site with no findings', () => {
    const s = summarizeAudit([], null, NO_THEN, NOW);
    expect(s).toEqual({
      score: null,
      scoreThen: null,
      scoreThenAt: null,
      open: 0,
      bySeverity: { critical: 0, high: 0, medium: 0, low: 0 },
      byCategory: { content: 0, crawlability: 0, discovery: 0, agent_readiness: 0 },
      topOpen: [],
      fixedInPeriod: [],
      fixedInPeriodTotal: 0,
      fixedSinceStart: 0,
      regressions: [],
      regressionsOpen: 0,
    });
  });

  it('counts open, fixed_pending and regressed as open, by severity and by category', () => {
    const s = summarizeAudit(
      [
        row({ id: 'a', status: 'open', severity: 'critical', category: 'crawlability' }),
        row({ id: 'b', status: 'fixed_pending', severity: 'high', category: 'content' }),
        row({
          id: 'c',
          status: 'regressed',
          severity: 'high',
          category: 'agent_readiness',
          regressedAt: daysAgo(1),
        }),
        row({ id: 'd', status: 'open', severity: 'low', category: 'discovery' }),
      ],
      70,
      NO_THEN,
      NOW,
    );
    expect(s.open).toBe(4);
    expect(s.bySeverity).toEqual({ critical: 1, high: 2, medium: 0, low: 1 });
    expect(s.byCategory).toEqual({
      content: 1,
      crawlability: 1,
      discovery: 1,
      agent_readiness: 1,
    });
  });

  it('leaves ignored findings out of every count and list', () => {
    const s = summarizeAudit(
      [row({ id: 'a', status: 'ignored', severity: 'critical' }), row({ id: 'b' })],
      null,
      NO_THEN,
      NOW,
    );
    expect(s.open).toBe(1);
    expect(s.bySeverity.critical).toBe(0);
    expect(s.topOpen.map((i) => i.ruleId)).toHaveLength(1);
  });

  it('lists the top 5 by severity, then newest first seen, then id', () => {
    const s = summarizeAudit(
      [
        row({ id: 'm-old', ruleId: 'r.m-old', severity: 'medium', firstSeenAt: daysAgo(30) }),
        row({ id: 'l1', ruleId: 'r.l1', severity: 'low' }),
        row({ id: 'h-new', ruleId: 'r.h-new', severity: 'high', firstSeenAt: daysAgo(1) }),
        row({ id: 'c1', ruleId: 'r.c1', severity: 'critical', firstSeenAt: daysAgo(50) }),
        row({ id: 'h-old', ruleId: 'r.h-old', severity: 'high', firstSeenAt: daysAgo(9) }),
        row({ id: 'm-new', ruleId: 'r.m-new', severity: 'medium', firstSeenAt: daysAgo(2) }),
        row({ id: 'm-new-b', ruleId: 'r.m-new-b', severity: 'medium', firstSeenAt: daysAgo(2) }),
      ],
      null,
      NO_THEN,
      NOW,
    );
    expect(s.open).toBe(7);
    expect(s.topOpen.map((i) => i.ruleId)).toEqual([
      'r.c1',
      'r.h-new',
      'r.h-old',
      'r.m-new',
      'r.m-new-b',
    ]);
  });

  it('titles an issue with the rule label, or the rule id when the rule is unknown, and has no fix text', () => {
    const s = summarizeAudit(
      [row({ id: 'a', ruleId: 'content.filler.high' }), row({ id: 'b', ruleId: 'gone.rule' })],
      null,
      NO_THEN,
      NOW,
    );
    const known = s.topOpen.find((i) => i.ruleId === 'content.filler.high')!;
    expect(known.label).toBe('Filler Words');
    expect(s.topOpen.find((i) => i.ruleId === 'gone.rule')!.label).toBe('gone.rule');
    expect(Object.keys(known).sort()).toEqual(['category', 'label', 'pages', 'ruleId', 'severity']);
  });

  it('counts every verified finding since the start, and lists those of the last 28 days, newest first', () => {
    const s = summarizeAudit(
      [
        row({ id: 'a', status: 'verified', ruleId: 'r.a', lastVerifiedAt: daysAgo(2) }),
        row({ id: 'b', status: 'verified', ruleId: 'r.b', lastVerifiedAt: daysAgo(27) }),
        row({ id: 'c', status: 'verified', ruleId: 'r.c', lastVerifiedAt: daysAgo(29) }),
        row({ id: 'd', status: 'verified', ruleId: 'r.d', lastVerifiedAt: daysAgo(400) }),
        row({ id: 'e', status: 'verified', ruleId: 'r.e', lastVerifiedAt: null }),
      ],
      null,
      NO_THEN,
      NOW,
    );
    expect(s.fixedSinceStart).toBe(5);
    expect(s.open).toBe(0);
    expect(s.fixedInPeriod).toEqual([
      { ruleId: 'r.a', label: 'r.a', pages: 1, date: '2026-12-21' },
      { ruleId: 'r.b', label: 'r.b', pages: 1, date: '2026-11-26' },
    ]);
    expect(s.fixedInPeriodTotal).toBe(2);
  });

  it('lists the fixes of a rule once, with its pages and the newest check date', () => {
    const s = summarizeAudit(
      [
        row({ id: 'a', status: 'verified', ruleId: 'r.many', lastVerifiedAt: daysAgo(10) }),
        row({ id: 'b', status: 'verified', ruleId: 'r.many', lastVerifiedAt: daysAgo(3) }),
        row({ id: 'c', status: 'verified', ruleId: 'r.many', lastVerifiedAt: daysAgo(5) }),
      ],
      null,
      NO_THEN,
      NOW,
    );
    expect(s.fixedInPeriod).toEqual([
      { ruleId: 'r.many', label: 'r.many', pages: 3, date: '2026-12-20' },
    ]);
    expect(s.fixedInPeriodTotal).toBe(3);
  });

  it('orders the fixes by date, then pages, then rule id', () => {
    const at = (n: number) => daysAgo(n + 0.01);
    const s = summarizeAudit(
      [
        row({ id: 'a', status: 'verified', ruleId: 'r.a', lastVerifiedAt: at(5) }),
        row({ id: 'b', status: 'verified', ruleId: 'r.b', lastVerifiedAt: at(2) }),
        row({ id: 'c1', status: 'verified', ruleId: 'r.c', lastVerifiedAt: at(5) }),
        row({ id: 'c2', status: 'verified', ruleId: 'r.c', lastVerifiedAt: at(6) }),
        row({ id: 'd', status: 'verified', ruleId: 'r.d', lastVerifiedAt: at(5) }),
      ],
      null,
      NO_THEN,
      NOW,
    );
    expect(s.fixedInPeriod.map((f) => f.ruleId)).toEqual(['r.b', 'r.c', 'r.a', 'r.d']);
  });

  it('lists at most 10 fixes and counts all of them in fixedInPeriodTotal', () => {
    const rows = Array.from({ length: 12 }, (_, i) =>
      row({
        id: `v${i}`,
        status: 'verified',
        ruleId: `r.v${String(i).padStart(2, '0')}`,
        lastVerifiedAt: daysAgo(i + 1),
      }),
    );
    const s = summarizeAudit(rows, null, NO_THEN, NOW);
    expect(s.fixedInPeriod).toHaveLength(10);
    expect(s.fixedInPeriod[0].ruleId).toBe('r.v00');
    expect(s.fixedInPeriodTotal).toBe(12);
  });

  it('takes the count since the start from the caller when the rows hold only the period', () => {
    const s = summarizeAudit(
      [row({ id: 'a', status: 'verified', lastVerifiedAt: daysAgo(2) })],
      null,
      NO_THEN,
      NOW,
      6,
    );
    expect(s.fixedSinceStart).toBe(6);
    expect(s.fixedInPeriodTotal).toBe(1);
  });

  it('gives a grouped rule the category of its highest-severity finding, then the newest, then the id', () => {
    const group = (rows: AuditRow[]) =>
      summarizeAudit(rows, null, NO_THEN, NOW).topOpen[0].category;
    expect(
      group([
        row({ id: 'a', ruleId: 'r.x', severity: 'low', category: 'content' }),
        row({ id: 'b', ruleId: 'r.x', severity: 'high', category: 'discovery' }),
      ]),
    ).toBe('discovery');
    expect(
      group([
        row({
          id: 'a',
          ruleId: 'r.x',
          severity: 'high',
          category: 'content',
          firstSeenAt: daysAgo(9),
        }),
        row({
          id: 'b',
          ruleId: 'r.x',
          severity: 'high',
          category: 'discovery',
          firstSeenAt: daysAgo(2),
        }),
      ]),
    ).toBe('discovery');
    expect(
      group([
        row({ id: 'b', ruleId: 'r.x', severity: 'high', category: 'discovery' }),
        row({ id: 'a', ruleId: 'r.x', severity: 'high', category: 'content' }),
      ]),
    ).toBe('content');
  });

  it('gives a rule with an unknown severity the severity low', () => {
    const s = summarizeAudit([row({ ruleId: 'r.x', severity: 'weird' })], null, NO_THEN, NOW);
    expect(s.topOpen[0].severity).toBe('low');
  });

  it('lists a rule that fails on 7 pages once, with pages 7, and keeps the counts per finding', () => {
    const rows = Array.from({ length: 7 }, (_, i) =>
      row({ id: `p${i}`, ruleId: 'r.many', severity: 'medium', firstSeenAt: daysAgo(i + 1) }),
    );
    const s = summarizeAudit(rows, null, NO_THEN, NOW);
    expect(s.topOpen).toEqual([
      { ruleId: 'r.many', label: 'r.many', severity: 'medium', category: 'content', pages: 7 },
    ]);
    expect(s.open).toBe(7);
    expect(s.bySeverity.medium).toBe(7);
    expect(s.byCategory.content).toBe(7);
  });

  it('gives a grouped rule the highest severity of its findings', () => {
    const s = summarizeAudit(
      [
        row({ id: 'a', ruleId: 'r.x', severity: 'low' }),
        row({ id: 'b', ruleId: 'r.x', severity: 'high' }),
        row({ id: 'c', ruleId: 'r.x', severity: 'medium' }),
      ],
      null,
      NO_THEN,
      NOW,
    );
    expect(s.topOpen).toEqual([
      { ruleId: 'r.x', label: 'r.x', severity: 'high', category: 'content', pages: 3 },
    ]);
  });

  it('ranks a high rule on 1 page above a medium rule on 9 pages', () => {
    const rows = [
      ...Array.from({ length: 9 }, (_, i) =>
        row({ id: `m${i}`, ruleId: 'r.med', severity: 'medium' }),
      ),
      row({ id: 'h', ruleId: 'r.high', severity: 'high' }),
    ];
    expect(summarizeAudit(rows, null, NO_THEN, NOW).topOpen.map((i) => i.ruleId)).toEqual([
      'r.high',
      'r.med',
    ]);
  });

  it('ranks by pages, then newest first seen, then rule id, within a severity', () => {
    const s = summarizeAudit(
      [
        row({ id: 'a1', ruleId: 'r.a', firstSeenAt: daysAgo(9) }),
        row({ id: 'b1', ruleId: 'r.b', firstSeenAt: daysAgo(2) }),
        row({ id: 'c1', ruleId: 'r.c', firstSeenAt: daysAgo(2) }),
        row({ id: 'd1', ruleId: 'r.d', firstSeenAt: daysAgo(30) }),
        row({ id: 'd2', ruleId: 'r.d', firstSeenAt: daysAgo(31) }),
      ],
      null,
      NO_THEN,
      NOW,
    );
    expect(s.topOpen.map((i) => i.ruleId)).toEqual(['r.d', 'r.b', 'r.c', 'r.a']);
  });

  it('counts a regressed finding with a recent check as open, not as a fix', () => {
    const s = summarizeAudit(
      [
        row({
          id: 'a',
          status: 'regressed',
          lastVerifiedAt: daysAgo(3),
          regressedAt: daysAgo(1),
        }),
      ],
      null,
      NO_THEN,
      NOW,
    );
    expect(s.open).toBe(1);
    expect(s.fixedInPeriod).toEqual([]);
    expect(s.fixedSinceStart).toBe(0);
    expect(s.regressions).toEqual([
      {
        ruleId: 'content.filler.high',
        label: 'Filler Words',
        regressedAt: daysAgo(1).toISOString(),
      },
    ]);
  });

  it('counts a finding that regressed and was verified again once, as a fix', () => {
    const s = summarizeAudit(
      [
        row({
          id: 'a',
          status: 'verified',
          lastVerifiedAt: daysAgo(1),
          regressedAt: daysAgo(6),
        }),
      ],
      null,
      NO_THEN,
      NOW,
    );
    expect(s.open).toBe(0);
    expect(s.regressions).toEqual([]);
    expect(s.fixedSinceStart).toBe(1);
    expect(s.fixedInPeriod).toHaveLength(1);
  });

  it('lists regressions newest first and stops at 20', () => {
    const rows = Array.from({ length: 25 }, (_, i) =>
      row({
        id: `r${String(i).padStart(2, '0')}`,
        status: 'regressed',
        regressedAt: daysAgo(i + 1),
      }),
    );
    const s = summarizeAudit(rows, null, NO_THEN, NOW);
    expect(s.open).toBe(25);
    expect(s.regressionsOpen).toBe(25);
    expect(s.regressions).toHaveLength(20);
    expect(s.regressions[0].regressedAt).toBe(daysAgo(1).toISOString());
  });

  it('counts a finding with a severity or category that is not known as open without a bucket', () => {
    const s = summarizeAudit([row({ severity: 'weird', category: 'odd' })], null, NO_THEN, NOW);
    expect(s.open).toBe(1);
    expect(Object.values(s.bySeverity).reduce((a, b) => a + b, 0)).toBe(0);
    expect(Object.values(s.byCategory).reduce((a, b) => a + b, 0)).toBe(0);
  });
});
