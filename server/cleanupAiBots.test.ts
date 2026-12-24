import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// The retention of the AI bot visits: page rows 90 days, totals 16 months, and
// everything 90 days after the owner lost the plan. The select, update and mark
// run on the in-memory fake. The batched deletes go through pool.query, which
// is a mock here: server/tests/aiBots.db.test.ts proves the SQL.

const h = vi.hoisted(() => ({ query: vi.fn() }));

vi.mock('drizzle-orm', async () => ({
  ...(await vi.importActual<object>('drizzle-orm')),
  ...(await import('./tests/helpers/fakeDrizzle')).fakeOperators,
}));
vi.mock('./db', async () => ({
  pool: { query: h.query },
  db: (await import('./tests/helpers/fakeDrizzle')).fakeDb.db,
}));

import { fakeDb } from './tests/helpers/fakeDrizzle';
import { users } from '@shared/schemas/auth';
import { domains } from '@shared/schemas/domains';
import { aiBotSites as sites, cloudflareDomainLinks as links } from '@shared/schemas/aiBots';
import { markLostAiBots, purgeLostAiBots, purgeOldAiBotRows } from './cleanupAiBots';

const NOW = new Date('2026-12-23T12:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000);
const BATCH = 5_000;

type Reply = { rows?: { domain_id: string }[]; rowCount?: number };
let replies: ((sql: string, params: unknown[]) => Reply)[];
const calls = () => h.query.mock.calls as [string, unknown[]][];
const deletesFrom = (table: string) =>
  calls().filter(([sql]) => sql.includes(`DELETE FROM ${table}`));
const rowsOf = (...ids: string[]) => ids.map((domain_id) => ({ domain_id }));

beforeEach(() => {
  fakeDb.reset();
  replies = [];
  h.query.mockReset().mockImplementation(async (sql: string, params: unknown[]) => {
    return (replies.shift() ?? (() => ({ rows: [], rowCount: 0 })))(sql, params);
  });
});

interface SiteSeed {
  plan?: string;
  role?: string;
  archived?: boolean;
  historyLostAt?: Date | null;
}

/** An owner, a domain and its AI bot site. */
function seedSite(o: SiteSeed = {}) {
  const user = fakeDb.seed(users, { plan: o.plan ?? 'free', role: o.role ?? 'user' });
  const dom = fakeDb.seed(domains, {
    userId: user.id,
    hostname: `${Math.random().toString(36).slice(2, 10)}.example.com`,
    archivedAt: o.archived ? new Date('2026-12-01T00:00:00Z') : null,
  });
  return fakeDb.seed(sites, {
    domainId: dom.id,
    source: 'cloudflare',
    historyLostAt: o.historyLostAt ?? null,
  });
}

function seedLink(domainId: unknown, loaded: boolean = true) {
  return fakeDb.seed(links, {
    domainId,
    zoneRowId: `z-${String(domainId)}`,
    historyLoadedAt: loaded ? new Date('2026-06-01T00:00:00Z') : null,
    lastSyncedDay: loaded ? '2026-12-20' : null,
  });
}

describe('markLostAiBots', () => {
  it('marks a site whose owner lacks the feature', async () => {
    const site = seedSite({ plan: 'free' });
    await markLostAiBots(NOW);
    expect(site.historyLostAt).toEqual(NOW);
  });

  it('keeps the first mark: a later run does not move it', async () => {
    const first = daysAgo(30);
    const site = seedSite({ plan: 'free', historyLostAt: first });
    await markLostAiBots(NOW);
    expect(site.historyLostAt).toEqual(first);
  });

  it('clears the mark when the owner has the feature again', async () => {
    const site = seedSite({ plan: 'pro', historyLostAt: daysAgo(30) });
    await markLostAiBots(NOW);
    expect(site.historyLostAt).toBeNull();
  });

  it('treats an admin as an owner with the feature', async () => {
    const site = seedSite({ plan: 'free', role: 'admin', historyLostAt: daysAgo(30) });
    await markLostAiBots(NOW);
    expect(site.historyLostAt).toBeNull();
  });

  it('leaves a paid owner without a mark alone', async () => {
    const site = seedSite({ plan: 'pro' });
    await markLostAiBots(NOW);
    expect(site.historyLostAt).toBeNull();
  });

  it('covers the site of an archived domain', async () => {
    const lost = seedSite({ plan: 'free', archived: true });
    const back = seedSite({ plan: 'pro', archived: true, historyLostAt: daysAgo(5) });
    await markLostAiBots(NOW);
    expect(lost.historyLostAt).toEqual(NOW);
    expect(back.historyLostAt).toBeNull();
  });

  it('returns the number of sites it marked and cleared', async () => {
    seedSite({ plan: 'free' });
    seedSite({ plan: 'free' });
    seedSite({ plan: 'pro', historyLostAt: daysAgo(3) });
    seedSite({ plan: 'pro' });
    expect(await markLostAiBots(NOW)).toEqual({ marked: 2, cleared: 1 });
  });

  it('does nothing when there is no site', async () => {
    expect(await markLostAiBots(NOW)).toEqual({ marked: 0, cleared: 0 });
  });
});

describe('purgeLostAiBots', () => {
  it('deletes the rows of a site lost 90 days ago and resets its link', async () => {
    const site = seedSite({ historyLostAt: daysAgo(90) });
    const link = seedLink(site.domainId);
    replies = [() => ({ rows: rowsOf(site.domainId as string) }), () => ({ rows: [] })];

    expect(await purgeLostAiBots(NOW)).toBe(1);

    expect(deletesFrom('ai_bot_daily')).toHaveLength(1);
    expect(deletesFrom('ai_bot_page_daily')).toHaveLength(1);
    for (const [, params] of [
      ...deletesFrom('ai_bot_daily'),
      ...deletesFrom('ai_bot_page_daily'),
    ]) {
      expect(params).toEqual([[site.domainId], BATCH]);
    }
    expect(link.historyLoadedAt).toBeNull();
    expect(link.lastSyncedDay).toBeNull();
  });

  it('keeps everything of a site lost 89 days ago', async () => {
    const site = seedSite({ historyLostAt: daysAgo(89) });
    const link = seedLink(site.domainId);

    expect(await purgeLostAiBots(NOW)).toBe(0);

    expect(h.query).not.toHaveBeenCalled();
    expect(link.historyLoadedAt).not.toBeNull();
    expect(link.lastSyncedDay).not.toBeNull();
  });

  it('keeps everything of a site that never lost the feature', async () => {
    const site = seedSite();
    seedLink(site.domainId);
    expect(await purgeLostAiBots(NOW)).toBe(0);
    expect(h.query).not.toHaveBeenCalled();
  });

  it('touches only the expired sites', async () => {
    const old = seedSite({ historyLostAt: daysAgo(120) });
    const recent = seedSite({ historyLostAt: daysAgo(10) });
    const oldLink = seedLink(old.domainId);
    const recentLink = seedLink(recent.domainId);
    replies = [() => ({ rows: rowsOf(old.domainId as string) })];

    await purgeLostAiBots(NOW);

    for (const [, params] of calls()) expect(params[0]).toEqual([old.domainId]);
    expect(oldLink.historyLoadedAt).toBeNull();
    expect(recentLink.historyLoadedAt).not.toBeNull();
  });

  it('purges a site whose first load failed partway (rows stored, link never loaded)', async () => {
    const site = seedSite({ historyLostAt: daysAgo(100) });
    seedLink(site.domainId, false);
    replies = [() => ({ rows: rowsOf(site.domainId as string) })];
    expect(await purgeLostAiBots(NOW)).toBe(1);
  });

  it('does nothing twice: a purged site is not counted again', async () => {
    const site = seedSite({ historyLostAt: daysAgo(100) });
    seedLink(site.domainId);
    replies = [() => ({ rows: rowsOf(site.domainId as string) })];
    expect(await purgeLostAiBots(NOW)).toBe(1);
    expect(await purgeLostAiBots(NOW)).toBe(0);
  });

  it('goes on in batches while a batch is full, and stops at a short one', async () => {
    const site = seedSite({ historyLostAt: daysAgo(100) });
    const full = () => ({ rows: rowsOf(...Array(BATCH).fill(site.domainId as string)) });
    replies = [full, full, () => ({ rows: rowsOf(site.domainId as string) })];

    await purgeLostAiBots(NOW);

    expect(deletesFrom('ai_bot_daily')).toHaveLength(3);
    expect(deletesFrom('ai_bot_page_daily')).toHaveLength(1);
  });

  it('stops a table after 20 batches and leaves the link as it is for the next run', async () => {
    const site = seedSite({ historyLostAt: daysAgo(100) });
    const link = seedLink(site.domainId);
    const full = () => ({ rows: rowsOf(...Array(BATCH).fill(site.domainId as string)) });
    h.query.mockReset().mockImplementation(async () => full());

    expect(await purgeLostAiBots(NOW)).toBe(1);

    expect(deletesFrom('ai_bot_daily')).toHaveLength(20);
    expect(deletesFrom('ai_bot_page_daily')).toHaveLength(20);
    expect(link.historyLoadedAt).not.toBeNull();
  });

  it('works for a site without a link', async () => {
    const site = seedSite({ historyLostAt: daysAgo(100) });
    replies = [() => ({ rows: rowsOf(site.domainId as string) })];
    expect(await purgeLostAiBots(NOW)).toBe(1);
  });
});

describe('purgeOldAiBotRows', () => {
  it('deletes page rows older than 90 days and totals older than 16 months', async () => {
    replies = [() => ({ rowCount: 3 }), () => ({ rowCount: 4 })];

    expect(await purgeOldAiBotRows(NOW)).toBe(7);

    expect(deletesFrom('ai_bot_page_daily')[0][1]).toEqual(['2026-09-24', BATCH]);
    expect(deletesFrom('ai_bot_daily')[0][1]).toEqual(['2025-08-23', BATCH]);
  });

  it('deletes by date only, so a visit of the cutoff day stays', async () => {
    await purgeOldAiBotRows(NOW);
    for (const [sql] of calls()) expect(sql).toMatch(/WHERE date < \$1/);
  });

  it('goes on in batches while a batch is full', async () => {
    // The page table answers first: 2 full batches and a short one.
    replies = [
      () => ({ rowCount: BATCH }),
      () => ({ rowCount: BATCH }),
      () => ({ rowCount: 12 }),
      () => ({ rowCount: 0 }),
    ];
    expect(await purgeOldAiBotRows(NOW)).toBe(2 * BATCH + 12);
    expect(deletesFrom('ai_bot_page_daily')).toHaveLength(3);
    expect(deletesFrom('ai_bot_daily')).toHaveLength(1);
  });

  it('stops a table after 20 batches', async () => {
    h.query.mockReset().mockImplementation(async () => ({ rowCount: BATCH }));
    expect(await purgeOldAiBotRows(NOW)).toBe(2 * 20 * BATCH);
    expect(deletesFrom('ai_bot_page_daily')).toHaveLength(20);
    expect(deletesFrom('ai_bot_daily')).toHaveLength(20);
  });

  it('keeps the day of the month when the earlier month is shorter', async () => {
    await purgeOldAiBotRows(new Date('2027-06-30T10:00:00Z'));
    expect(deletesFrom('ai_bot_daily')[0][1]).toEqual(['2026-02-28', BATCH]);
  });

  it('counts a missing rowCount as 0', async () => {
    h.query.mockReset().mockResolvedValue({});
    expect(await purgeOldAiBotRows(NOW)).toBe(0);
  });
});

describe('a self-hosted copy', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('keeps the visits of every user, also with an old mark on the row', async () => {
    vi.stubEnv('SELF_HOSTED', '1');
    const free = seedSite({ plan: 'free' });
    const old = seedSite({ plan: 'free', historyLostAt: daysAgo(200) });
    await markLostAiBots(NOW);
    expect(free.historyLostAt).toBeNull();
    expect(old.historyLostAt).toBeNull();
    expect(await purgeLostAiBots(NOW)).toBe(0);
    expect(calls()).toEqual([]);
  });
});
