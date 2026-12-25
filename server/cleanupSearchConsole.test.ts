import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// After a downgrade the stored Search Console history stays for 90 days.
// The database is the in-memory fake, so the real delete and update run.

vi.mock('drizzle-orm', async () => ({
  ...(await vi.importActual<object>('drizzle-orm')),
  ...(await import('./tests/helpers/fakeDrizzle')).fakeOperators,
}));
vi.mock('./db', async () => ({
  pool: {},
  db: (await import('./tests/helpers/fakeDrizzle')).fakeDb.db,
}));
vi.mock('./storage', () => ({ storage: {} }));

import { fakeDb } from './tests/helpers/fakeDrizzle';
import { users } from '@shared/schemas/auth';
import { domains } from '@shared/schemas/domains';
import {
  searchConsoleDomainLinks as links,
  searchConsoleDaily as daily,
} from '@shared/schemas/searchConsole';
import { markLostSearchConsoleHistory, purgeLostSearchConsoleHistory } from './cleanup';

const NOW = new Date('2026-12-10T12:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000);

beforeEach(() => fakeDb.reset());

function seed(
  historyLostAt: Date | null,
  domainId: string,
  historyLoadedAt: Date | null = new Date('2026-06-01T00:00:00Z'),
) {
  const link = fakeDb.seed(links, {
    domainId,
    propertyId: `p-${domainId}`,
    historyLoadedAt,
    lastSyncedAt: new Date('2026-09-01T00:00:00Z'),
    historyLostAt,
  });
  fakeDb.seed(daily, {
    domainId,
    propertyId: `p-${domainId}`,
    date: '2026-12-01',
    scope: 'overall',
    clicks: 1,
    impressions: 2,
  });
  return link;
}

describe('purgeLostSearchConsoleHistory', () => {
  it('deletes the rows of a link lost 90 days ago and resets historyLoadedAt', async () => {
    const link = seed(daysAgo(90), 'd1');
    const n = await purgeLostSearchConsoleHistory(NOW);
    expect(n).toBe(1);
    expect(fakeDb.rows(daily)).toHaveLength(0);
    expect(link.historyLoadedAt).toBeNull();
    expect(link.lastSyncedAt).toBeNull();
  });

  it('purges a link whose first load failed partway (rows stored, historyLoadedAt still null)', async () => {
    const link = seed(daysAgo(100), 'd1', null);
    const n = await purgeLostSearchConsoleHistory(NOW);
    expect(n).toBe(1);
    expect(fakeDb.rows(daily)).toHaveLength(0);
    expect(link.historyLoadedAt).toBeNull();
    expect(link.lastSyncedAt).toBeNull();
  });

  it('keeps the rows of a link lost 89 days ago', async () => {
    const link = seed(daysAgo(89), 'd1');
    const n = await purgeLostSearchConsoleHistory(NOW);
    expect(n).toBe(0);
    expect(fakeDb.rows(daily)).toHaveLength(1);
    expect(link.historyLoadedAt).not.toBeNull();
  });

  it('keeps the rows of a link that never lost the feature', async () => {
    seed(null, 'd1');
    await purgeLostSearchConsoleHistory(NOW);
    expect(fakeDb.rows(daily)).toHaveLength(1);
  });

  it('deletes only the rows of the expired links', async () => {
    seed(daysAgo(120), 'old');
    seed(daysAgo(10), 'recent');
    await purgeLostSearchConsoleHistory(NOW);
    expect(fakeDb.rows(daily).map((r) => r.domainId)).toEqual(['recent']);
  });

  it('does nothing twice: a purged link is not picked up again', async () => {
    seed(daysAgo(100), 'd1');
    await purgeLostSearchConsoleHistory(NOW);
    expect(await purgeLostSearchConsoleHistory(NOW)).toBe(0);
  });

  it('does nothing twice for a partial first load either', async () => {
    seed(daysAgo(100), 'd1', null);
    expect(await purgeLostSearchConsoleHistory(NOW)).toBe(1);
    expect(await purgeLostSearchConsoleHistory(NOW)).toBe(0);
  });
});

interface PlanSeed {
  plan?: string;
  role?: string;
  archived?: boolean;
  connectionStatus?: string;
  historyLostAt?: Date | null;
}

/** An owner, a domain and its link. The connection status is not read by the plan pass. */
function seedPlan(o: PlanSeed = {}) {
  const user = fakeDb.seed(users, { plan: o.plan ?? 'free', role: o.role ?? 'user' });
  const dom = fakeDb.seed(domains, {
    userId: user.id,
    hostname: `${Math.random().toString(36).slice(2, 10)}.example.com`,
    archivedAt: o.archived ? new Date('2026-12-01T00:00:00Z') : null,
  });
  return fakeDb.seed(links, {
    domainId: dom.id,
    propertyId: `p-${dom.id}`,
    historyLostAt: o.historyLostAt ?? null,
    connectionStatus: o.connectionStatus ?? 'active',
  });
}

describe('markLostSearchConsoleHistory', () => {
  const saved = process.env.SEARCH_CONSOLE_ENABLED;
  afterEach(() => {
    if (saved === undefined) delete process.env.SEARCH_CONSOLE_ENABLED;
    else process.env.SEARCH_CONSOLE_ENABLED = saved;
  });

  it('marks a link whose owner lacks the feature', async () => {
    const link = seedPlan({ plan: 'free' });
    await markLostSearchConsoleHistory(NOW);
    expect(link.historyLostAt).toEqual(NOW);
  });

  it('keeps the first mark: a later run does not move it', async () => {
    const first = daysAgo(30);
    const link = seedPlan({ plan: 'free', historyLostAt: first });
    await markLostSearchConsoleHistory(NOW);
    expect(link.historyLostAt).toEqual(first);
  });

  it('clears the mark when the owner has the feature again', async () => {
    const link = seedPlan({ plan: 'pro', historyLostAt: daysAgo(30) });
    await markLostSearchConsoleHistory(NOW);
    expect(link.historyLostAt).toBeNull();
  });

  it('treats an admin as an owner with the feature', async () => {
    const link = seedPlan({ plan: 'free', role: 'admin', historyLostAt: daysAgo(30) });
    await markLostSearchConsoleHistory(NOW);
    expect(link.historyLostAt).toBeNull();
  });

  it('leaves a paid owner without a mark alone', async () => {
    const link = seedPlan({ plan: 'pro' });
    await markLostSearchConsoleHistory(NOW);
    expect(link.historyLostAt).toBeNull();
  });

  it('covers a link of an archived domain', async () => {
    const lost = seedPlan({ plan: 'free', archived: true });
    const back = seedPlan({ plan: 'pro', archived: true, historyLostAt: daysAgo(5) });
    await markLostSearchConsoleHistory(NOW);
    expect(lost.historyLostAt).toEqual(NOW);
    expect(back.historyLostAt).toBeNull();
  });

  it('covers a link whose connection is revoked', async () => {
    const lost = seedPlan({ plan: 'free', connectionStatus: 'revoked' });
    const back = seedPlan({ plan: 'pro', connectionStatus: 'revoked', historyLostAt: daysAgo(5) });
    await markLostSearchConsoleHistory(NOW);
    expect(lost.historyLostAt).toEqual(NOW);
    expect(back.historyLostAt).toBeNull();
  });

  it('works with the kill switch off, and the purge then deletes the rows', async () => {
    delete process.env.SEARCH_CONSOLE_ENABLED;
    const link = seedPlan({ plan: 'free', historyLostAt: daysAgo(91), archived: true });
    fakeDb.seed(daily, {
      domainId: link.domainId,
      propertyId: link.propertyId,
      date: '2026-12-01',
      scope: 'overall',
      clicks: 1,
      impressions: 2,
    });
    await markLostSearchConsoleHistory(NOW);
    expect(link.historyLostAt).toEqual(daysAgo(91));
    expect(await purgeLostSearchConsoleHistory(NOW)).toBe(1);
    expect(fakeDb.rows(daily)).toHaveLength(0);
  });

  it('returns the number of links it marked and cleared', async () => {
    seedPlan({ plan: 'free' });
    seedPlan({ plan: 'free' });
    seedPlan({ plan: 'pro', historyLostAt: daysAgo(3) });
    seedPlan({ plan: 'pro' });
    expect(await markLostSearchConsoleHistory(NOW)).toEqual({ marked: 2, cleared: 1 });
  });
});

describe('a self-hosted copy', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('keeps the history of every user, also with an old mark on the row', async () => {
    vi.stubEnv('SELF_HOSTED', '1');
    const free = seedPlan({ plan: 'free' });
    const old = seedPlan({ plan: 'free', historyLostAt: daysAgo(200) });
    fakeDb.seed(daily, { domainId: old.domainId, date: '2026-06-01', scope: 'overall' });
    await markLostSearchConsoleHistory(NOW);
    expect(free.historyLostAt).toBeNull();
    expect(old.historyLostAt).toBeNull();
    expect(await purgeLostSearchConsoleHistory(NOW)).toBe(0);
    expect(fakeDb.rows(daily)).toHaveLength(1);
  });
});
