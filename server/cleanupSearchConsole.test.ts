import { describe, it, expect, vi, beforeEach } from 'vitest';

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
import {
  searchConsoleDomainLinks as links,
  searchConsoleDaily as daily,
} from '@shared/schemas/searchConsole';
import { purgeLostSearchConsoleHistory } from './cleanup';

const NOW = new Date('2026-12-10T12:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000);

beforeEach(() => fakeDb.reset());

function seed(historyLostAt: Date | null, domainId: string) {
  const link = fakeDb.seed(links, {
    domainId,
    propertyId: `p-${domainId}`,
    historyLoadedAt: new Date('2026-06-01T00:00:00Z'),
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
});
