import { describe, it, expect, vi, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';

/**
 * Daily series, fix markers and fix before/after. The database is the
 * in-memory fake. Google and the token lookup are mocked: no test calls them.
 */

const h = vi.hoisted(() => ({
  queryAnalytics: vi.fn(),
  withAccessToken: vi.fn(),
  caps: { dateWithAi: true, pageWithAi: true, pageFilterWithAi: true },
}));

vi.mock('drizzle-orm', async () => ({
  ...(await vi.importActual<object>('drizzle-orm')),
  ...(await import('../../tests/helpers/fakeDrizzle')).fakeOperators,
}));
vi.mock('../../db', async () => ({
  db: (await import('../../tests/helpers/fakeDrizzle')).fakeDb.db,
}));
vi.mock('./googleClient', async () => {
  const actual = await vi.importActual<typeof import('./googleClient')>('./googleClient');
  return { ...actual, queryAnalytics: h.queryAnalytics, GSC_CAPABILITIES: h.caps };
});
vi.mock('./connections', () => ({ withAccessToken: h.withAccessToken }));

import { fakeDb } from '../../tests/helpers/fakeDrizzle';
import { domains } from '@shared/schemas/domains';
import { findings } from '@shared/schemas/findings';
import {
  searchConsoleConnections as connections,
  searchConsoleProperties as properties,
  searchConsoleDomainLinks as links,
  searchConsoleDaily as daily,
} from '@shared/schemas/searchConsole';
import { GoogleApiError, GrantRevokedError } from './googleClient';
import { DomainNotFoundError } from './liveData';
import { pageUrlFilter } from './matching';
import {
  FindingNotFoundError,
  clearFixImpactCache,
  getDailyHistory,
  getDailySeries,
  getFixImpact,
  getFixMarkers,
  seriesRange,
} from './history';

const NOW = new Date('2026-12-10T12:00:00Z'); // last final day: 2026-12-07
const USER = randomUUID();

let domainId: string;
let propertyId: string;

/** The default link: first load on 2026-06-01, last sync at NOW (last synced day 2026-12-07). */
const LOADED_AT = new Date('2026-06-01T00:00:00Z');
const SYNCED_AT = new Date('2026-12-10T04:00:00Z');

function seedAll(
  opts: {
    link?: boolean;
    connectionStatus?: string;
    historyLoadedAt?: Date | null;
    lastSyncedAt?: Date | null;
  } = {},
) {
  const d = fakeDb.seed(domains, { userId: USER, hostname: 'example.com', archivedAt: null });
  const c = fakeDb.seed(connections, { userId: USER, status: opts.connectionStatus ?? 'active' });
  const p = fakeDb.seed(properties, {
    connectionId: c.id,
    userId: USER,
    siteUrl: 'sc-domain:example.com',
    permissionLevel: 'siteOwner',
  });
  if (opts.link !== false)
    fakeDb.seed(links, {
      domainId: d.id,
      propertyId: p.id,
      filtered: false,
      // The first 16-month load: overall covered from 2025-02-01, AI from 2026-05-18.
      historyLoadedAt: opts.historyLoadedAt === undefined ? LOADED_AT : opts.historyLoadedAt,
      lastSyncedAt:
        opts.lastSyncedAt !== undefined
          ? opts.lastSyncedAt
          : opts.historyLoadedAt === null
            ? null
            : SYNCED_AT,
    });
  domainId = d.id as string;
  propertyId = p.id as string;
}

function seedDay(date: string, scope: 'overall' | 'generativeAi', clicks: number, impressions = 0) {
  fakeDb.seed(daily, { domainId, propertyId, date, scope, clicks, impressions });
}

function seedFinding(over: Record<string, unknown> = {}) {
  return fakeDb.seed(findings, {
    userId: USER,
    ownerKey: `domain:${domainId}`,
    fingerprint: randomUUID(),
    ruleId: 'rule-a',
    status: 'verified',
    scopeLevel: 'page',
    primaryUrl: 'https://example.com/a',
    lastVerifiedAt: new Date('2026-11-20T09:00:00Z'),
    ...over,
  });
}

beforeEach(() => {
  fakeDb.reset();
  clearFixImpactCache();
  h.caps.pageFilterWithAi = true;
  h.queryAnalytics.mockReset().mockResolvedValue([]);
  h.withAccessToken.mockReset().mockImplementation(async (_id: string, fn: any) => fn('token'));
});

describe('seriesRange', () => {
  it('ends 3 days before today and spans 28, 90 and 486 days', () => {
    expect(seriesRange('28d', NOW)).toEqual({ start: '2026-11-10', end: '2026-12-07' });
    expect(seriesRange('3m', NOW)).toEqual({ start: '2026-09-09', end: '2026-12-07' });
    expect(seriesRange('16m', NOW)).toEqual({ start: '2025-08-09', end: '2026-12-07' });
  });
});

describe('getDailySeries', () => {
  // historyLoadedAt null (no full load yet): the stored rows alone say what is
  // known, from the first to the last stored row.
  it('fills missing days with 0 inside the stored range only', async () => {
    seedAll({ historyLoadedAt: null });
    seedDay('2026-12-01', 'generativeAi', 2, 20);
    seedDay('2026-12-01', 'overall', 5);
    seedDay('2026-12-04', 'overall', 7);
    const series = await getDailySeries(domainId, '28d', NOW);
    expect(series.map((r) => r.date)).toEqual([
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
    ]);
    expect(series[0]).toEqual({ date: '2026-12-01', aiClicks: 2, aiImpressions: 20, webClicks: 5 });
    // After the last stored AI day the AI numbers are unknown, not 0.
    expect(series[1]).toEqual({
      date: '2026-12-02',
      aiClicks: null,
      aiImpressions: null,
      webClicks: 0,
    });
    expect(series[3].webClicks).toBe(7);
  });

  it('fills a missing day with AI 0 inside the stored AI span', async () => {
    seedAll({ historyLoadedAt: null });
    seedDay('2026-12-01', 'generativeAi', 2, 20);
    seedDay('2026-12-03', 'generativeAi', 1, 10);
    seedDay('2026-12-01', 'overall', 5);
    seedDay('2026-12-03', 'overall', 5);
    const series = await getDailySeries(domainId, '28d', NOW);
    expect(series[1]).toMatchObject({ date: '2026-12-02', aiClicks: 0, aiImpressions: 0 });
  });

  it('gives null AI numbers before the first AI day (2026-05-18)', async () => {
    seedAll();
    seedDay('2026-05-16', 'overall', 4);
    seedDay('2026-05-17', 'overall', 4);
    seedDay('2026-05-18', 'overall', 4);
    seedDay('2026-05-18', 'generativeAi', 0, 0);
    seedDay('2026-05-19', 'overall', 4);
    seedDay('2026-05-19', 'generativeAi', 3, 30);
    const series = await getDailySeries(domainId, '16m', NOW);
    const byDate = new Map(series.map((r) => [r.date, r]));
    expect(byDate.get('2026-05-16')).toMatchObject({ aiClicks: null, aiImpressions: null });
    expect(byDate.get('2026-05-17')).toMatchObject({ aiClicks: null, aiImpressions: null });
    expect(byDate.get('2026-05-18')).toMatchObject({ aiClicks: 0, aiImpressions: 0 });
    expect(byDate.get('2026-05-19')).toMatchObject({ aiClicks: 3, aiImpressions: 30 });
  });

  it('gives null AI numbers when no AI row is stored (the AI fetch failed)', async () => {
    seedAll({ historyLoadedAt: null });
    seedDay('2026-12-01', 'overall', 5);
    seedDay('2026-12-02', 'overall', 6);
    const series = await getDailySeries(domainId, '28d', NOW);
    expect(series).toHaveLength(2);
    for (const row of series) {
      expect(row.aiClicks).toBeNull();
      expect(row.aiImpressions).toBeNull();
    }
    expect(series.map((r) => r.webClicks)).toEqual([5, 6]);
  });

  it('is empty when nothing is stored and no full load ran', async () => {
    seedAll({ historyLoadedAt: null });
    expect(await getDailySeries(domainId, '16m', NOW)).toEqual([]);
  });

  it('gives every covered day as 0 after a full load that stored nothing (no traffic)', async () => {
    seedAll();
    const series = await getDailySeries(domainId, '28d', NOW);
    expect(series).toHaveLength(28);
    expect(series[0]).toEqual({ date: '2026-11-10', aiClicks: 0, aiImpressions: 0, webClicks: 0 });
    expect(series.every((r) => r.aiClicks === 0 && r.webClicks === 0)).toBe(true);
    // The fix dialog says 0 for the same days.
    const f = seedFinding({
      scopeLevel: 'site',
      primaryUrl: null,
      lastVerifiedAt: new Date('2026-11-24T08:00:00Z'),
    });
    const impact = await getFixImpact(USER, domainId, f.id as string, NOW);
    expect(impact.after).toEqual({
      ai: { clicks: 0, impressions: 0 },
      web: { clicks: 0, impressions: 0 },
    });
  });

  it('starts at the range start when older rows exist, ends at the range end', async () => {
    seedAll();
    seedDay('2026-01-01', 'overall', 1);
    seedDay('2026-12-09', 'overall', 3); // after the last final day
    const series = await getDailySeries(domainId, '28d', NOW);
    expect(series).toHaveLength(28);
    expect(series[0].date).toBe('2026-11-10');
    expect(series[27].date).toBe('2026-12-07');
  });

  it('ignores the rows of other domains', async () => {
    seedAll({ historyLoadedAt: null });
    seedDay('2026-12-01', 'overall', 5);
    fakeDb.seed(daily, {
      domainId: randomUUID(),
      propertyId,
      date: '2026-11-15',
      scope: 'overall',
      clicks: 99,
      impressions: 0,
    });
    const series = await getDailySeries(domainId, '28d', NOW);
    expect(series.map((r) => r.date)).toEqual(['2026-12-01']);
  });
});

/** The series rows from `start` to `end`, by date. */
function daysOf<T extends { date: string }>(series: T[], start: string, end: string): T[] {
  return series.filter((r) => r.date >= start && r.date <= end);
}

describe('getDailySeries after the first full load', () => {
  it('gives 0, not null, on the days Google left out of a small site (sparse AI rows)', async () => {
    seedAll();
    seedDay('2026-11-20', 'overall', 3);
    seedDay('2026-11-20', 'generativeAi', 1, 12);
    const series = await getDailySeries(domainId, '28d', NOW);
    // The whole range is covered: 2025-02-01 (first load) to 2026-12-07 (last synced day).
    expect(series).toHaveLength(28);
    expect(series[0].date).toBe('2026-11-10');
    expect(series[27].date).toBe('2026-12-07');
    for (const row of series) {
      expect(row.aiClicks).not.toBeNull();
      expect(row.aiImpressions).not.toBeNull();
    }
    const byDate = new Map(series.map((r) => [r.date, r]));
    expect(byDate.get('2026-11-20')).toEqual({
      date: '2026-11-20',
      aiClicks: 1,
      aiImpressions: 12,
      webClicks: 3,
    });
    expect(byDate.get('2026-11-10')).toEqual({
      date: '2026-11-10',
      aiClicks: 0,
      aiImpressions: 0,
      webClicks: 0,
    });
    expect(byDate.get('2026-12-07')).toMatchObject({ aiClicks: 0, aiImpressions: 0 });
  });

  it('keeps the AI numbers null before 2026-05-18 and 0 from that day on', async () => {
    seedAll();
    seedDay('2026-03-01', 'overall', 4);
    seedDay('2026-07-01', 'generativeAi', 2, 20);
    const series = await getDailySeries(domainId, '16m', NOW);
    expect(series[0].date).toBe('2025-08-09');
    const byDate = new Map(series.map((r) => [r.date, r]));
    expect(byDate.get('2025-08-09')).toMatchObject({ aiClicks: null, webClicks: 0 });
    expect(byDate.get('2026-05-17')).toMatchObject({ aiClicks: null, aiImpressions: null });
    expect(byDate.get('2026-05-18')).toMatchObject({ aiClicks: 0, aiImpressions: 0 });
    expect(byDate.get('2026-07-01')).toMatchObject({ aiClicks: 2, aiImpressions: 20 });
    expect(byDate.get('2026-12-07')).toMatchObject({ aiClicks: 0, aiImpressions: 0 });
    expect(daysOf(series, '2025-08-09', '2026-05-17').every((r) => r.aiClicks === null)).toBe(true);
    expect(daysOf(series, '2026-05-18', '2026-12-07').every((r) => r.aiClicks !== null)).toBe(true);
  });

  it('ends at the last synced day: the days after it are not stored yet', async () => {
    // Synced on 2026-12-08: the last synced day is 2026-12-05.
    seedAll({ lastSyncedAt: new Date('2026-12-08T04:00:00Z') });
    seedDay('2026-11-20', 'overall', 3);
    const series = await getDailySeries(domainId, '28d', NOW);
    expect(series[0].date).toBe('2026-11-10');
    expect(series[series.length - 1].date).toBe('2026-12-05');
    expect(series.every((r) => r.aiClicks === 0)).toBe(true);
  });

  it('still shows a stored row after the last synced day', async () => {
    seedAll({ lastSyncedAt: new Date('2026-12-08T04:00:00Z') });
    seedDay('2026-12-06', 'overall', 5);
    seedDay('2026-12-06', 'generativeAi', 1, 10);
    const series = await getDailySeries(domainId, '28d', NOW);
    expect(series[series.length - 1]).toEqual({
      date: '2026-12-06',
      aiClicks: 1,
      aiImpressions: 10,
      webClicks: 5,
    });
  });

  it('covers the whole 16-month range after a first load this month', async () => {
    // Loaded on 2026-12-01: the first load starts 2025-08-01, before the range start 2025-08-09.
    seedAll({ historyLoadedAt: new Date('2026-12-01T04:00:00Z') });
    seedDay('2026-11-20', 'overall', 3);
    const series = await getDailySeries(domainId, '16m', NOW);
    expect(series[0]).toEqual({
      date: '2025-08-09',
      aiClicks: null,
      aiImpressions: null,
      webClicks: 0,
    });
    expect(series[series.length - 1].date).toBe('2026-12-07');
  });
});

describe('getDailySeries and getFixImpact agree', () => {
  /** Sum the chart days of one window. Null when one day is unknown (null or not in the series). */
  function chartSum(
    series: Awaited<ReturnType<typeof getDailySeries>>,
    win: { start: string; end: string },
    scope: 'ai' | 'web',
  ) {
    const byDate = new Map(series.map((r) => [r.date, r]));
    let clicks = 0;
    let impressions = 0;
    for (
      let ms = Date.parse(`${win.start}T00:00:00Z`);
      ms <= Date.parse(`${win.end}T00:00:00Z`);
      ms += 86_400_000
    ) {
      const row = byDate.get(new Date(ms).toISOString().slice(0, 10));
      if (!row) return null;
      if (scope === 'ai') {
        if (row.aiClicks === null || row.aiImpressions === null) return null;
        clicks += row.aiClicks;
        impressions += row.aiImpressions;
      } else {
        clicks += row.webClicks;
      }
    }
    return scope === 'ai' ? { clicks, impressions } : { clicks };
  }

  it('on a small site with sparse rows: the same 0 days, the same sums', async () => {
    seedAll();
    seedDay('2026-10-20', 'overall', 2, 20);
    seedDay('2026-10-20', 'generativeAi', 1, 10);
    seedDay('2026-11-25', 'overall', 4, 40);
    seedDay('2026-11-25', 'generativeAi', 2, 30);
    const f = seedFinding({
      scopeLevel: 'site',
      primaryUrl: null,
      lastVerifiedAt: new Date('2026-11-10T08:00:00Z'),
    });
    const impact = await getFixImpact(USER, domainId, f.id as string, NOW);
    const series = await getDailySeries(domainId, '3m', NOW);
    const before = { start: '2026-10-13', end: '2026-11-09' };
    const after = { start: '2026-11-10', end: '2026-12-07' };

    expect(impact.status).toBe('ok');
    expect(impact.reason).toBeUndefined();
    expect(chartSum(series, before, 'ai')).toEqual(impact.before.ai);
    expect(chartSum(series, after, 'ai')).toEqual(impact.after.ai);
    expect(chartSum(series, before, 'web')).toEqual({ clicks: impact.before.web?.clicks });
    expect(chartSum(series, after, 'web')).toEqual({ clicks: impact.after.web?.clicks });
    expect(impact.before.ai).toEqual({ clicks: 1, impressions: 10 });
    expect(impact.after.ai).toEqual({ clicks: 2, impressions: 30 });
  });

  it('ends the after window at the last synced day, as the chart does', async () => {
    // Synced on 2026-12-09: the last synced day is 2026-12-06, so 7 days after a fix on 2026-11-30.
    seedAll({ lastSyncedAt: new Date('2026-12-09T04:00:00Z') });
    seedDay('2026-12-02', 'generativeAi', 3, 30);
    const f = seedFinding({
      scopeLevel: 'site',
      primaryUrl: null,
      lastVerifiedAt: new Date('2026-11-30T08:00:00Z'),
    });
    const impact = await getFixImpact(USER, domainId, f.id as string, NOW);
    const series = await getDailySeries(domainId, '28d', NOW);
    expect(impact.daysAfter).toBe(7);
    expect(series[series.length - 1].date).toBe('2026-12-06');
    expect(chartSum(series, { start: '2026-11-30', end: '2026-12-06' }, 'ai')).toEqual(
      impact.after.ai,
    );
    expect(impact.after.ai).toEqual({ clicks: 3, impressions: 30 });
  });

  it('before the first full load: an uncovered window is null in both', async () => {
    seedAll({ historyLoadedAt: null });
    seedDay('2026-11-01', 'overall', 5, 50);
    seedDay('2026-11-01', 'generativeAi', 1, 10);
    seedDay('2026-12-07', 'overall', 7, 70);
    seedDay('2026-12-07', 'generativeAi', 2, 20);
    const f = seedFinding({
      scopeLevel: 'site',
      primaryUrl: null,
      lastVerifiedAt: new Date('2026-11-10T08:00:00Z'),
    });
    const impact = await getFixImpact(USER, domainId, f.id as string, NOW);
    const series = await getDailySeries(domainId, '3m', NOW);
    const before = { start: '2026-10-13', end: '2026-11-09' };
    const after = { start: '2026-11-10', end: '2026-12-07' };
    expect(impact.before).toEqual({ ai: null, web: null });
    expect(chartSum(series, before, 'ai')).toBeNull();
    expect(chartSum(series, after, 'ai')).toEqual(impact.after.ai);
    expect(impact.after.ai).toEqual({ clicks: 2, impressions: 20 });
  });

  it('gives null AI after numbers when a sync stored the web rows and failed on AI', async () => {
    // Synced on 2026-12-08 (last synced day 2026-12-05). The next sync stored the overall
    // row of 2026-12-06 and failed on AI, so lastSyncedAt did not move.
    seedAll({ lastSyncedAt: new Date('2026-12-08T04:00:00Z') });
    seedDay('2026-12-06', 'overall', 4, 40);
    seedDay('2026-11-25', 'generativeAi', 2, 20);
    const f = seedFinding({
      scopeLevel: 'site',
      primaryUrl: null,
      lastVerifiedAt: new Date('2026-11-20T08:00:00Z'),
    });
    const impact = await getFixImpact(USER, domainId, f.id as string, NOW);
    const series = await getDailySeries(domainId, '28d', NOW);
    // 2026-12-06 has web data but no AI data: AI null on the chart, so no AI sum either.
    expect(series.find((r) => r.date === '2026-12-06')).toMatchObject({
      aiClicks: null,
      webClicks: 4,
    });
    expect(impact.status).toBe('ok');
    expect(impact.reason).toBe('history_incomplete');
    expect(impact.daysAfter).toBe(17);
    expect(impact.after.web).toEqual({ clicks: 4, impressions: 40 });
    expect(impact.after.ai).toBeNull();
    expect(chartSum(series, { start: '2026-11-20', end: '2026-12-06' }, 'ai')).toBeNull();
    expect(impact.before.ai).toEqual({ clicks: 0, impressions: 0 });
  });
});

describe('getFixMarkers', () => {
  it('groups two fixes on one UTC day and keeps the days ascending', async () => {
    seedAll();
    const a = seedFinding({ ruleId: 'r1', lastVerifiedAt: new Date('2026-11-20T23:30:00Z') });
    const b = seedFinding({
      ruleId: 'r2',
      primaryUrl: null,
      lastVerifiedAt: new Date('2026-11-20T01:00:00Z'),
    });
    const c = seedFinding({ ruleId: 'r3', lastVerifiedAt: new Date('2026-11-15T10:00:00Z') });
    const markers = await getFixMarkers(domainId, '2026-11-10');
    expect(markers.map((m) => m.date)).toEqual(['2026-11-15', '2026-11-20']);
    expect(markers[0].fixes).toEqual([
      { findingId: c.id, ruleId: 'r3', primaryUrl: 'https://example.com/a' },
    ]);
    expect(markers[1].fixes.map((f) => f.findingId).sort()).toEqual([a.id, b.id].sort());
    expect(markers[1].fixes.find((f) => f.findingId === b.id)?.primaryUrl).toBeNull();
  });

  it('skips unverified findings, other domains and days before from; keeps regressed ones', async () => {
    seedAll();
    seedFinding({ lastVerifiedAt: null, status: 'open' });
    seedFinding({ ownerKey: `domain:${randomUUID()}` });
    seedFinding({ lastVerifiedAt: new Date('2026-11-01T00:00:00Z') });
    const regressed = seedFinding({ status: 'regressed' });
    const markers = await getFixMarkers(domainId, '2026-11-10');
    expect(markers).toHaveLength(1);
    expect(markers[0].fixes[0].findingId).toBe(regressed.id);
  });
});

it('getFixMarkers: a changed choice about AI training is no fix', async () => {
  seedAll();
  seedFinding({ ruleId: 'crawl.robots.training_blocked' });
  const fix = seedFinding({ ruleId: 'crawl.robots.ai_blocked' });
  const markers = await getFixMarkers(domainId, '2026-11-10');
  expect(markers.flatMap((m) => m.fixes.map((f) => f.findingId))).toEqual([fix.id]);
});

describe('getFixImpact, site level', () => {
  function seedSiteWindows() {
    // Fix verified 2026-11-10: before 2026-10-13..2026-11-09, after 2026-11-10..2026-12-07.
    seedDay('2026-10-13', 'overall', 10, 100);
    seedDay('2026-11-09', 'overall', 5, 50);
    seedDay('2026-11-10', 'overall', 20, 200);
    seedDay('2026-12-07', 'overall', 1, 10);
    seedDay('2026-12-08', 'overall', 500, 500); // outside the after window
    seedDay('2026-10-12', 'overall', 500, 500); // outside the before window
    seedDay('2026-10-20', 'generativeAi', 2, 20);
    seedDay('2026-11-12', 'generativeAi', 4, 40);
  }

  it('sums stored rows for both windows and makes no Google call', async () => {
    seedAll();
    seedSiteWindows();
    const f = seedFinding({
      scopeLevel: 'site',
      primaryUrl: null,
      lastVerifiedAt: new Date('2026-11-10T08:00:00Z'),
    });
    const out = await getFixImpact(USER, domainId, f.id as string, NOW);
    expect(out).toEqual({
      status: 'ok',
      level: 'site',
      daysAfter: 28,
      before: { web: { clicks: 15, impressions: 150 }, ai: { clicks: 2, impressions: 20 } },
      after: { web: { clicks: 21, impressions: 210 }, ai: { clicks: 4, impressions: 40 } },
    });
    expect(h.queryAnalytics).not.toHaveBeenCalled();
    expect(h.withAccessToken).not.toHaveBeenCalled();
  });

  it('counts the days so far: a fix verified 10 days ago has 8 final days', async () => {
    seedAll();
    const f = seedFinding({
      scopeLevel: 'site',
      primaryUrl: null,
      lastVerifiedAt: new Date('2026-11-30T08:00:00Z'),
    });
    const out = await getFixImpact(USER, domainId, f.id as string, NOW);
    expect(out.status).toBe('ok');
    expect(out.daysAfter).toBe(8);
  });

  it('has no after numbers when no final day has passed since the fix', async () => {
    seedAll();
    // Verified 2026-12-08: the before window ends 2026-12-07, the last synced day.
    const f = seedFinding({
      scopeLevel: 'site',
      primaryUrl: null,
      lastVerifiedAt: new Date('2026-12-08T08:00:00Z'),
    });
    const out = await getFixImpact(USER, domainId, f.id as string, NOW);
    expect(out.status).toBe('ok');
    expect(out.reason).toBeUndefined();
    expect(out.daysAfter).toBe(0);
    expect(out.after).toEqual({ ai: null, web: null });
    expect(out.before.web).toEqual({ clicks: 0, impressions: 0 });
  });

  it('gives null, not 0, for a before window that ends after the last synced day', async () => {
    seedAll();
    seedDay('2026-11-20', 'overall', 3, 30);
    seedDay('2026-11-20', 'generativeAi', 1, 10);
    // Verified yesterday: the before window (2026-11-11..2026-12-08) ends after 2026-12-07.
    const f = seedFinding({
      scopeLevel: 'site',
      primaryUrl: null,
      lastVerifiedAt: new Date('2026-12-09T08:00:00Z'),
    });
    const out = await getFixImpact(USER, domainId, f.id as string, NOW);
    expect(out).toMatchObject({ status: 'not_available', reason: 'history_incomplete' });
    expect(out.before).toEqual({ ai: null, web: null });
    expect(out.after).toEqual({ ai: null, web: null });
  });

  it('drops the before AI numbers when the window starts before 2026-05-18', async () => {
    seedAll();
    seedDay('2026-05-10', 'overall', 3, 30);
    seedDay('2026-06-02', 'generativeAi', 6, 60);
    seedDay('2026-06-02', 'overall', 9, 90);
    const f = seedFinding({
      scopeLevel: 'site',
      primaryUrl: null,
      lastVerifiedAt: new Date('2026-06-01T08:00:00Z'),
    });
    const out = await getFixImpact(USER, domainId, f.id as string, NOW);
    expect(out.status).toBe('ok');
    expect(out.reason).toBe('before_ai_data');
    expect(out.before.ai).toBeNull();
    expect(out.before.web).toEqual({ clicks: 3, impressions: 30 });
    expect(out.after.ai).toEqual({ clicks: 6, impressions: 60 });
    expect(out.after.web).toEqual({ clicks: 9, impressions: 90 });
  });

  it('is not_available history_incomplete when no history is stored yet', async () => {
    seedAll({ historyLoadedAt: null });
    const f = seedFinding({
      scopeLevel: 'site',
      primaryUrl: null,
      lastVerifiedAt: new Date('2026-11-10T08:00:00Z'),
    });
    const out = await getFixImpact(USER, domainId, f.id as string, NOW);
    expect(out).toMatchObject({ status: 'not_available', reason: 'history_incomplete' });
    expect(out.before).toEqual({ ai: null, web: null });
    expect(out.after).toEqual({ ai: null, web: null });
  });

  it('gives null, not 0, for a window that starts before the first stored day', async () => {
    seedAll({ historyLoadedAt: null });
    // Stored only from 2026-11-01: the before window (2026-10-13..) is not covered.
    seedDay('2026-11-01', 'overall', 5, 50);
    seedDay('2026-11-01', 'generativeAi', 1, 10);
    seedDay('2026-11-12', 'overall', 7, 70);
    seedDay('2026-11-12', 'generativeAi', 2, 20);
    const f = seedFinding({
      scopeLevel: 'site',
      primaryUrl: null,
      lastVerifiedAt: new Date('2026-11-10T08:00:00Z'),
    });
    const out = await getFixImpact(USER, domainId, f.id as string, NOW);
    expect(out.status).toBe('ok');
    expect(out.reason).toBe('history_incomplete');
    expect(out.before).toEqual({ ai: null, web: null });
    expect(out.after).toEqual({
      web: { clicks: 7, impressions: 70 },
      ai: { clicks: 2, impressions: 20 },
    });
  });

  it('gives null for a window before the first 16-month load', async () => {
    // Loaded on 2026-07-01: overall covered from 2025-03-01 only.
    seedAll({ historyLoadedAt: new Date('2026-07-01T00:00:00Z') });
    seedDay('2025-03-01', 'overall', 4, 40);
    const f = seedFinding({
      scopeLevel: 'site',
      primaryUrl: null,
      lastVerifiedAt: new Date('2025-03-01T08:00:00Z'),
    });
    const out = await getFixImpact(USER, domainId, f.id as string, NOW);
    expect(out.status).toBe('ok');
    expect(out.reason).toBe('history_incomplete');
    expect(out.before.web).toBeNull();
    expect(out.after.web).toEqual({ clicks: 4, impressions: 40 });
  });

  it('a loaded history counts days Google left out (no traffic) as 0', async () => {
    seedAll();
    seedDay('2026-11-20', 'overall', 3, 30);
    const f = seedFinding({
      scopeLevel: 'site',
      primaryUrl: null,
      lastVerifiedAt: new Date('2026-11-10T08:00:00Z'),
    });
    const out = await getFixImpact(USER, domainId, f.id as string, NOW);
    expect(out.reason).toBeUndefined();
    expect(out.before.web).toEqual({ clicks: 0, impressions: 0 });
    expect(out.before.ai).toEqual({ clicks: 0, impressions: 0 });
  });

  it('says the AI numbers cover the whole property for a filtered link', async () => {
    seedAll();
    h.caps.pageFilterWithAi = false;
    fakeDb.rows(links)[0].filtered = true;
    seedDay('2026-11-20', 'generativeAi', 3, 30);
    const f = seedFinding({
      scopeLevel: 'site',
      primaryUrl: null,
      lastVerifiedAt: new Date('2026-11-10T08:00:00Z'),
    });
    const out = await getFixImpact(USER, domainId, f.id as string, NOW);
    expect(out).toMatchObject({
      status: 'ok',
      property: 'sc-domain:example.com',
      aiScopeWholeProperty: true,
    });
  });

  it('has no whole-property note when Google filters AI answers by page', async () => {
    seedAll();
    h.caps.pageFilterWithAi = true;
    fakeDb.rows(links)[0].filtered = true;
    const f = seedFinding({
      scopeLevel: 'site',
      primaryUrl: null,
      lastVerifiedAt: new Date('2026-11-10T08:00:00Z'),
    });
    const out = await getFixImpact(USER, domainId, f.id as string, NOW);
    expect(out.aiScopeWholeProperty).toBeUndefined();
  });

  it('is not_available when the domain has no linked property', async () => {
    seedAll({ link: false });
    const f = seedFinding({ scopeLevel: 'site', primaryUrl: null });
    const out = await getFixImpact(USER, domainId, f.id as string, NOW);
    expect(out.status).toBe('not_available');
    expect(out.reason).toBeUndefined();
    expect(out.level).toBe('site');
    expect(out.before).toEqual({ ai: null, web: null });
  });

  it('throws FindingNotFoundError for a finding of another domain or user', async () => {
    seedAll();
    const other = seedFinding({ ownerKey: `domain:${randomUUID()}` });
    const foreign = seedFinding({ userId: randomUUID() });
    await expect(getFixImpact(USER, domainId, other.id as string, NOW)).rejects.toBeInstanceOf(
      FindingNotFoundError,
    );
    await expect(getFixImpact(USER, domainId, foreign.id as string, NOW)).rejects.toBeInstanceOf(
      FindingNotFoundError,
    );
    await expect(getFixImpact(USER, domainId, randomUUID(), NOW)).rejects.toBeInstanceOf(
      FindingNotFoundError,
    );
  });

  it('throws DomainNotFoundError for a domain that is not the caller', async () => {
    seedAll();
    const f = seedFinding();
    await expect(getFixImpact(randomUUID(), domainId, f.id as string, NOW)).rejects.toBeInstanceOf(
      DomainNotFoundError,
    );
  });
});

describe('getFixImpact, page level', () => {
  /** Answers by scope and window: web 10/100 before, 30/300 after, AI 1/10 and 3/30. */
  function answer() {
    h.queryAnalytics.mockImplementation(async (_t: string, _s: string, q: any) => {
      const after = q.startDate >= '2026-11-20';
      if (q.scope === 'generativeAi') {
        return [
          after
            ? { keys: [], clicks: 3, impressions: 30 }
            : { keys: [], clicks: 1, impressions: 10 },
        ];
      }
      return [
        after
          ? { keys: [], clicks: 30, impressions: 300 }
          : { keys: [], clicks: 10, impressions: 100 },
      ];
    });
  }

  it('queries the page for both scopes and both windows, with one token', async () => {
    seedAll();
    answer();
    const f = seedFinding(); // verified 2026-11-20
    const out = await getFixImpact(USER, domainId, f.id as string, NOW);
    expect(out).toEqual({
      status: 'ok',
      level: 'page',
      daysAfter: 18,
      before: { ai: { clicks: 1, impressions: 10 }, web: { clicks: 10, impressions: 100 } },
      after: { ai: { clicks: 3, impressions: 30 }, web: { clicks: 30, impressions: 300 } },
    });
    expect(h.queryAnalytics).toHaveBeenCalledTimes(4);
    expect(h.withAccessToken).toHaveBeenCalledTimes(1);
    const calls = h.queryAnalytics.mock.calls.map((c) => c[2]);
    for (const q of calls) {
      expect(q.pageRegex).toBe(pageUrlFilter('https://example.com/a'));
      expect(q.pageEquals).toBeUndefined();
      expect(q.dimensions).toBeUndefined();
    }
    expect(calls.map((q) => [q.scope, q.startDate, q.endDate].join('|')).sort()).toEqual(
      [
        'generativeAi|2026-10-23|2026-11-19',
        'generativeAi|2026-11-20|2026-12-07',
        'overall|2026-10-23|2026-11-19',
        'overall|2026-11-20|2026-12-07',
      ].sort(),
    );
  });

  it('reads the capability flag at call time', async () => {
    seedAll();
    answer();
    const f = seedFinding();
    h.caps.pageFilterWithAi = false;
    const off = await getFixImpact(USER, domainId, f.id as string, NOW);
    expect(off.reason).toBe('ai_page_unsupported');
    h.caps.pageFilterWithAi = true;
    const on = await getFixImpact(USER, domainId, f.id as string, NOW);
    expect(on.reason).toBeUndefined();
    expect(on.before.ai).toEqual({ clicks: 1, impressions: 10 });
  });

  it('serves a second call from the cache', async () => {
    seedAll();
    answer();
    const f = seedFinding();
    await getFixImpact(USER, domainId, f.id as string, NOW);
    h.queryAnalytics.mockClear();
    h.withAccessToken.mockClear();
    const out = await getFixImpact(USER, domainId, f.id as string, NOW);
    expect(out.status).toBe('ok');
    expect(h.queryAnalytics).not.toHaveBeenCalled();
    expect(h.withAccessToken).not.toHaveBeenCalled();
  });

  it('leaves the AI numbers out when Google cannot filter AI answers by page', async () => {
    seedAll();
    answer();
    h.caps.pageFilterWithAi = false;
    const f = seedFinding();
    const out = await getFixImpact(USER, domainId, f.id as string, NOW);
    expect(out.status).toBe('ok');
    expect(out.reason).toBe('ai_page_unsupported');
    expect(out.before.ai).toBeNull();
    expect(out.after.ai).toBeNull();
    expect(out.before.web).toEqual({ clicks: 10, impressions: 100 });
    expect(h.queryAnalytics.mock.calls.every((c) => c[2].scope === 'overall')).toBe(true);
  });

  it('keeps web numbers and drops the before AI numbers for an old fix', async () => {
    seedAll();
    answer();
    const f = seedFinding({ lastVerifiedAt: new Date('2026-06-01T00:00:00Z') });
    const out = await getFixImpact(USER, domainId, f.id as string, NOW);
    expect(out.status).toBe('ok');
    expect(out.reason).toBe('before_ai_data');
    expect(out.before.ai).toBeNull();
    expect(out.after.ai).not.toBeNull();
    expect(out.before.web).not.toBeNull();
  });

  it('is not_available outside_window for a page fix older than 16 months, with no Google call', async () => {
    seedAll();
    const f = seedFinding({ lastVerifiedAt: new Date('2025-07-01T00:00:00Z') });
    const out = await getFixImpact(USER, domainId, f.id as string, NOW);
    expect(out).toMatchObject({
      status: 'not_available',
      reason: 'outside_window',
      level: 'page',
      before: { ai: null, web: null },
      after: { ai: null, web: null },
    });
    expect(h.withAccessToken).not.toHaveBeenCalled();
  });

  it('answers status error when Google fails, and does not cache it', async () => {
    seedAll();
    h.queryAnalytics.mockRejectedValue(new GoogleApiError(500, 'boom'));
    const f = seedFinding();
    const out = await getFixImpact(USER, domainId, f.id as string, NOW);
    expect(out).toMatchObject({ status: 'error', level: 'page', before: { ai: null, web: null } });
    answer();
    const again = await getFixImpact(USER, domainId, f.id as string, NOW);
    expect(again.status).toBe('ok');
  });

  it('answers status error when the grant is revoked', async () => {
    seedAll();
    h.withAccessToken.mockRejectedValue(new GrantRevokedError());
    const f = seedFinding();
    const out = await getFixImpact(USER, domainId, f.id as string, NOW);
    expect(out.status).toBe('error');
  });

  it('answers status error for a revoked connection without calling Google', async () => {
    seedAll({ connectionStatus: 'revoked' });
    const f = seedFinding();
    const out = await getFixImpact(USER, domainId, f.id as string, NOW);
    expect(out.status).toBe('error');
    expect(h.withAccessToken).not.toHaveBeenCalled();
  });

  it('has no after numbers and no after queries when the fix is too recent', async () => {
    seedAll();
    answer();
    const f = seedFinding({ lastVerifiedAt: new Date('2026-12-09T08:00:00Z') });
    const out = await getFixImpact(USER, domainId, f.id as string, NOW);
    expect(out.daysAfter).toBe(0);
    expect(out.after).toEqual({ ai: null, web: null });
    expect(out.before.web).not.toBeNull();
    expect(h.queryAnalytics.mock.calls.every((c) => c[2].endDate <= '2026-12-08')).toBe(true);
  });
});

describe('getDailyHistory', () => {
  it('keeps only the markers inside the series span', async () => {
    seedAll({ historyLoadedAt: null });
    seedDay('2026-12-01', 'overall', 5);
    seedDay('2026-12-04', 'overall', 7);
    const inside = seedFinding({ lastVerifiedAt: new Date('2026-12-02T10:00:00Z') });
    seedFinding({ lastVerifiedAt: new Date('2026-11-20T10:00:00Z') }); // before the span
    seedFinding({ lastVerifiedAt: new Date('2026-12-05T10:00:00Z') }); // after the span
    seedFinding({ lastVerifiedAt: new Date('2026-12-09T10:00:00Z') }); // after the last final day
    const out = await getDailyHistory(domainId, '28d', NOW);
    expect(out.series.map((r) => r.date)).toEqual([
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
    ]);
    expect(out.markers.map((m) => m.date)).toEqual(['2026-12-02']);
    expect(out.markers[0].fixes[0].findingId).toBe(inside.id);
  });

  it('has no markers when nothing is stored', async () => {
    seedAll({ historyLoadedAt: null });
    seedFinding();
    expect(await getDailyHistory(domainId, '28d', NOW)).toEqual({ series: [], markers: [] });
  });
});
