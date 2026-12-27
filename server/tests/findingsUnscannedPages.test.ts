import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The stored findings of a site when a page gave no result, on the in-memory database. */
vi.mock('drizzle-orm', async () => ({
  ...(await vi.importActual<object>('drizzle-orm')),
  ...(await import('./helpers/fakeDrizzle')).fakeOperators,
}));
vi.mock('../db', async () => ({ db: (await import('./helpers/fakeDrizzle')).fakeDb.db }));
const mocks = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock('../services/siteFixPlanLoader', () => ({
  findRunById: mocks.run,
  loadFixPlanForRun: async () => ({ actions: [], generatedAt: '' }),
}));
vi.mock('../services/domainService', () => ({
  getDomain: async () => ({ id: 'd1', userId: 'u1', hostname: 'example.com' }),
  findVerifiedDomainForUrl: vi.fn(),
}));
vi.mock('../services/findings/trainingRow', () => ({ moveTrainingRow: vi.fn() }));

import { siteAnalysisPages } from '@shared/schemas/domains';
import { findings } from '@shared/schemas/findings';
import { fingerprint, siteTarget, targetKey } from '../services/findings/fingerprint';
import { reconcileSiteAnalysisFindings } from '../services/findings/reconcileSiteAnalysis';
import { fakeDb } from './helpers/fakeDrizzle';

const RULE = 'content.citations.thin';
const OTHER_RULE = 'content.author.missing';
const SITE = siteTarget('https://example.com');
const BAD = 'https://example.com/bad';

const finding = (ruleId: string, target: string, over: Record<string, unknown> = {}) =>
  fakeDb.seed(findings, {
    userId: 'u1',
    ownerKey: 'domain:d1',
    ruleId,
    fingerprint: fingerprint(ruleId, target),
    targetKey: targetKey(target),
    status: 'open',
    severity: 'high',
    ...over,
  });

const siteStatus = (ruleId: string) =>
  fakeDb.rows(findings).find((r) => r.fingerprint === fingerprint(ruleId, SITE))?.status;

beforeEach(() => {
  fakeDb.reset();
  mocks.run.mockResolvedValue({ id: 'sa1', userId: 'u1', domainId: 'd1', failedPages: 1 });
  fakeDb.seed(siteAnalysisPages, { siteAnalysisId: 'sa1', url: BAD, status: 'failed' });
  finding(RULE, SITE);
  finding(OTHER_RULE, SITE);
});

describe('a site run with a page that gave no result', () => {
  it.each(['domain:d1', 'origin:https://example.com'])(
    'keeps the finding that is open on the page (%s), and closes the other',
    async (ownerKey) => {
      finding(RULE, BAD, { ownerKey });
      await reconcileSiteAnalysisFindings('sa1');
      expect(siteStatus(RULE)).toBe('open');
      expect(siteStatus(OTHER_RULE)).toBe('verified');
    },
  );

  it('closes the finding when it is fixed on the page', async () => {
    finding(RULE, BAD, { status: 'verified' });
    await reconcileSiteAnalysisFindings('sa1');
    expect(siteStatus(RULE)).toBe('verified');
  });

  it('closes the finding when the page has a result in this run', async () => {
    mocks.run.mockResolvedValue({ id: 'sa1', userId: 'u1', domainId: 'd1', failedPages: 0 });
    fakeDb.rows(siteAnalysisPages)[0].status = 'complete';
    finding(RULE, BAD);
    await reconcileSiteAnalysisFindings('sa1');
    expect(siteStatus(RULE)).toBe('verified');
  });
});
