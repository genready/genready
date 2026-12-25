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

vi.mock('../utils/fetchWithTimeout', () => ({ fetchWithTimeout: vi.fn() }));

import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import { buildFixPlan } from '../services/fixPlanService';
import { projectFixPlan } from '../services/findings/project';
import { uncheckedSiteRules } from '../services/findings/uncheckedRules';
import { computeSiteChecks } from '../services/siteChecks';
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

describe('the llms.txt findings of three site runs', () => {
  /** A site run that gets this answer for llms.txt, up to its stored findings. */
  async function siteRun(answer: () => Response) {
    vi.mocked(fetchWithTimeout).mockImplementation(async (url) =>
      String(url).endsWith('/llms.txt') ? answer() : new Response('', { status: 404 }),
    );
    const checks = await computeSiteChecks({
      hostname: 'example.com',
      robotsTxt: null,
      discovered: [],
      pages: [],
    });
    const { actions } = buildFixPlan({ issues: [], checks, sections: null });
    return recordScan({
      userId: 'u1',
      ownerKey: 'domain:d1',
      target,
      observed: projectFixPlan(actions, { origin: 'https://example.com' }),
      scope: 'site',
      uncheckedRules: uncheckedSiteRules(checks),
    });
  }
  const llmsRows = () =>
    fakeDb
      .rows(findings)
      .filter((row) => String(row.ruleId).startsWith('discovery.llms_txt.'))
      .map((row) => [row.ruleId, row.status]);
  const malformed = () =>
    new Response('No heading here.', { headers: { 'content-type': 'text/plain' } });

  it.each([
    ['a server error', () => new Response('', { status: 503 })],
    [
      'a timeout',
      () => {
        throw new Error('Request timeout');
      },
    ],
  ])('do not change after %s, and nothing comes back as a regression', async (_name, failure) => {
    fakeDb.reset();
    const open = [['discovery.llms_txt.malformed', 'open']];

    await siteRun(malformed);
    expect(llmsRows()).toEqual(open);

    const failed = await siteRun(failure);
    expect(failed.statusChanges).toEqual([]);
    expect(llmsRows()).toEqual(open);

    const good = await siteRun(malformed);
    expect(good.regressed).toEqual([]);
    expect(llmsRows()).toEqual(open);
  });
});
