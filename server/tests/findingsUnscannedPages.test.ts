import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The stored findings of a site when a page gave no result, on the in-memory database. */
vi.mock('drizzle-orm', async () => ({
  ...(await vi.importActual<object>('drizzle-orm')),
  ...(await import('./helpers/fakeDrizzle')).fakeOperators,
}));
vi.mock('../db', async () => ({ db: (await import('./helpers/fakeDrizzle')).fakeDb.db }));
const mocks = vi.hoisted(() => ({ run: vi.fn(), actions: [] as object[] }));
vi.mock('../services/siteFixPlanLoader', () => ({
  findRunById: mocks.run,
  loadFixPlanForRun: async () => ({ actions: mocks.actions, generatedAt: '' }),
}));
vi.mock('../services/domainService', () => ({
  getDomain: async () => ({ id: 'd1', userId: 'u1', hostname: 'example.com' }),
  findVerifiedDomainForUrl: vi.fn(),
}));
vi.mock('../services/findings/trainingRow', () => ({ moveTrainingRow: vi.fn() }));

// computeSiteChecks reads the homepage. No test may open a connection.
vi.mock('../utils/fetchWithTimeout', () => ({
  fetchWithTimeout: vi.fn(async () => {
    throw new Error('no network in tests');
  }),
}));

import { siteAnalysisPages } from '@shared/schemas/domains';
import { analysisReports } from '@shared/schemas/reports';
import { findings } from '@shared/schemas/findings';
import { ruleVersion } from '@shared/findings/alertable';
import { computeSiteChecks } from '../services/siteChecks';
import { fingerprint, siteTarget, targetKey } from '../services/findings/fingerprint';
import { reconcileSiteAnalysisFindings } from '../services/findings/reconcileSiteAnalysis';
import { UNSCANNED_PAGE_DAYS } from '../services/findings/unscannedPages';
import { detectPageErrors, formatErrorMessage } from '../workers/analysis/errorDetection';
import { fakeDb } from './helpers/fakeDrizzle';

const RULE = 'content.citations.thin';
const OTHER_RULE = 'content.author.missing';
const SITE = siteTarget('https://example.com');
const BAD = 'https://example.com/bad';
const ROBOTS = 'crawl.robots.ai_blocked';
const DAY = 24 * 3600 * 1000;

/** What the worker stores for a page that answers with this status. */
const failure = (status: number) => {
  const { errorMessage, errorDetails } = detectPageErrors(status, '', 0, 0);
  return formatErrorMessage(errorMessage, errorDetails);
};

const finding = (ruleId: string, target: string, over: Record<string, unknown> = {}) =>
  fakeDb.seed(findings, {
    userId: 'u1',
    ownerKey: 'domain:d1',
    ruleId,
    fingerprint: fingerprint(ruleId, target),
    targetKey: targetKey(target),
    status: 'open',
    severity: 'high',
    lastSeenAt: new Date(Date.now() - 31 * DAY),
    ...over,
  });

const siteStatus = (ruleId: string) =>
  fakeDb.rows(findings).find((r) => r.fingerprint === fingerprint(ruleId, SITE))?.status;

beforeEach(() => {
  fakeDb.reset();
  mocks.actions = [];
  mocks.run.mockResolvedValue({ id: 'sa1', userId: 'u1', domainId: 'd1', failedPages: 1 });
  fakeDb.seed(analysisReports, { id: 'r1', status: 'failed', errorMessage: failure(503) });
  fakeDb.seed(siteAnalysisPages, {
    siteAnalysisId: 'sa1',
    url: BAD,
    status: 'failed',
    analysisReportId: 'r1',
  });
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

  it.each([404, 410])('closes the finding when the page is gone (%i)', async (status) => {
    fakeDb.rows(analysisReports)[0].errorMessage = failure(status);
    finding(RULE, BAD);
    await reconcileSiteAnalysisFindings('sa1');
    expect(siteStatus(RULE)).toBe('verified');
  });

  it('closes the finding when the page fails for too long', async () => {
    finding(RULE, BAD, { lastSeenAt: new Date(Date.now() - (UNSCANNED_PAGE_DAYS + 1) * DAY) });
    await reconcileSiteAnalysisFindings('sa1');
    expect(siteStatus(RULE)).toBe('verified');
  });

  // robots.txt is read once for the site, so a page without a result changes nothing.
  it('trusts the site check on robots.txt, so a later block is a regression', async () => {
    const siteChecks = await computeSiteChecks({
      hostname: 'example.com',
      robotsTxt: 'User-agent: *\nAllow: /',
      discovered: [],
      pages: [{ url: 'https://example.com/', pageType: 'homepage', schemaTypesFound: [] }],
      fetchText: async () => null,
    });
    finding(ROBOTS, SITE, { severity: 'critical' });
    finding(ROBOTS, BAD, { severity: 'critical' });

    const run = { id: 'sa1', userId: 'u1', domainId: 'd1', failedPages: 1, siteChecks };
    mocks.run.mockResolvedValue(run);
    await reconcileSiteAnalysisFindings('sa1');
    expect(siteStatus(ROBOTS)).toBe('verified');

    // PostgreSQL writes the version with a CASE that the in-memory database does not run.
    for (const row of fakeDb.rows(findings)) row.verifiedRuleVersion = ruleVersion(ROBOTS);
    mocks.actions = [
      {
        id: 'check-ai-access',
        metric: 'AI Access Rules',
        title: 'Unblock AI crawlers in robots.txt',
        severity: 'critical',
        category: 'crawlability',
        problem: 'p',
        fix: 'f',
        verifyUrls: [],
        affectedPageCount: 1,
      },
    ];
    const result = await reconcileSiteAnalysisFindings('sa1');
    expect(siteStatus(ROBOTS)).toBe('regressed');
    expect(result?.alertable.map((f) => f.ruleId)).toEqual([ROBOTS]);
  });

  it('keeps the robots.txt finding when the site check has no answer', async () => {
    finding(ROBOTS, SITE, { severity: 'critical' });
    finding(ROBOTS, BAD, { severity: 'critical' });
    await reconcileSiteAnalysisFindings('sa1');
    expect(siteStatus(ROBOTS)).toBe('open');
  });
});
