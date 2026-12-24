import { beforeEach, describe, expect, it, vi } from 'vitest';

/** recordScan on the in-memory database: a rule without an answer keeps its stored row. */
vi.mock('drizzle-orm', async () => ({
  ...(await vi.importActual<object>('drizzle-orm')),
  ...(await import('./helpers/fakeDrizzle')).fakeOperators,
}));
vi.mock('../db', async () => {
  const { fakeDb } = await import('./helpers/fakeDrizzle');
  const transaction = (run: (tx: typeof fakeDb) => unknown) => run(fakeDb);
  return { db: Object.assign(Object.create(fakeDb), { transaction }) };
});

import { findings } from '@shared/schemas/findings';
import { recordScan } from '../services/findings/store';
import { siteTarget, targetKey } from '../services/findings/fingerprint';
import { fakeDb } from './helpers/fakeDrizzle';

const target = siteTarget('https://example.com');
const rule = 'crawl.robots.ai_blocked';

describe('recordScan', () => {
  beforeEach(() => {
    fakeDb.reset();
    fakeDb.seed(findings, {
      userId: 'u1',
      ownerKey: 'domain:d1',
      fingerprint: 'fp1:aa',
      targetKey: targetKey(target),
      ruleId: rule,
      status: 'open',
    });
  });

  it.each([
    ['open', new Set([rule])],
    ['verified', new Set<string>()],
  ])('leaves the row %s', async (status, uncheckedRules) => {
    const scan = { userId: 'u1', ownerKey: 'domain:d1', target, observed: [], uncheckedRules };
    await recordScan({ ...scan, scope: 'site' });
    expect(fakeDb.rows(findings)).toMatchObject([{ status }]);
  });
});
