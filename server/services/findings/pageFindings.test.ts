import { describe, it, expect, vi, beforeEach } from 'vitest';

const patterns = vi.hoisted(() => [] as string[]);
vi.mock('drizzle-orm', async () => {
  const { fakeOperators } = await import('../../tests/helpers/fakeDrizzle');
  return {
    ...(await vi.importActual<object>('drizzle-orm')),
    ...fakeOperators,
    like: (column: unknown, pattern: string) => {
      patterns.push(pattern);
      return fakeOperators.like(column, pattern);
    },
  };
});
vi.mock('../../db', async () => ({
  db: (await import('../../tests/helpers/fakeDrizzle')).fakeDb.db,
}));

import { siteAnalyses, siteAnalysisPages } from '@shared/schemas/domains';
import { analysisReports } from '@shared/schemas/reports';
import { fakeDb } from '../../tests/helpers/fakeDrizzle';
import { scannedHost } from './pageFindings';

const USER = 'u1';
const DOMAIN = 'd1';

/** The fake gives the rows in the order of the calls. */
function analyzed(url: string): void {
  const { id } = fakeDb.seed(siteAnalyses, { domainId: DOMAIN, userId: USER });
  fakeDb.seed(siteAnalysisPages, { siteAnalysisId: id, status: 'complete', url });
}

beforeEach(() => {
  fakeDb.reset();
  patterns.length = 0;
});

describe('scannedHost', () => {
  it('takes a "_" in the hostname as it is, not as any character', async () => {
    analyzed('https://www.my-shop.example.com/a');
    analyzed('https://www.my_shop.example.com/a');
    expect(await scannedHost(USER, DOMAIN, 'my_shop.example.com')).toBe('www.my_shop.example.com');
  });

  it('looks at the newest 200 page reports only, when the site has no analysis', async () => {
    const report = (url: string) =>
      fakeDb.seed(analysisReports, { userId: USER, status: 'complete', url });
    for (let i = 0; i < 199; i++) report(`https://other.example.com/${i}`);
    report('https://www.near.example.com/a');
    report('https://www.far.example.com/a');
    expect(await scannedHost(USER, DOMAIN, 'near.example.com')).toBe('www.near.example.com');
    expect(await scannedHost(USER, DOMAIN, 'far.example.com')).toBe('far.example.com');
  });

  it('puts a backslash before each special character of LIKE', async () => {
    await scannedHost(USER, DOMAIN, 'a_b%c\\d');
    expect(patterns).toContain('https://a\\_b\\%c\\\\d/%');
  });
});
