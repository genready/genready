import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The stored findings of a site after a re-scan that gave no result for a page. */
vi.mock('drizzle-orm', async () => ({
  ...(await vi.importActual<object>('drizzle-orm')),
  ...(await import('./helpers/fakeDrizzle')).fakeOperators,
}));
vi.mock('../db', async () => ({ db: (await import('./helpers/fakeDrizzle')).fakeDb.db }));
vi.mock('../services/domainService', () => ({
  getDomain: async () => ({ id: 'd1', userId: 'u1', hostname: 'example.com' }),
  findVerifiedDomainForUrl: vi.fn(),
}));
vi.mock('../services/findings/trainingRow', () => ({ moveTrainingRow: vi.fn() }));
// A report here is only the list of the problems of its page.
vi.mock('../services/domainIssuesAggregator', () => ({
  computeDomainIssues: (pages: { url: string; report: { problems: string[] } | null }[]) =>
    [...new Set(pages.flatMap((page) => page.report?.problems ?? []))].map((metric) => ({
      metric,
      category: 'content',
      maxSeverity: 'high',
      affectedPageCount: 1,
      scannedPageCount: 1,
      confidence: 'exact',
      bySection: [],
      examplePages: [],
      commonFix: 'f',
      commonProblem: 'p',
    })),
}));

import { siteAnalyses, siteAnalysisPages } from '@shared/schemas/domains';
import { analysisReports } from '@shared/schemas/reports';
import { findings } from '@shared/schemas/findings';
import { ruleForChecklistMetric } from '@shared/findings/rules';
import { deleteCachedFixPlan } from '../services/fixPlanService';
import { fingerprint, siteTarget, targetKey } from '../services/findings/fingerprint';
import { reconcileSiteAnalysisFindings } from '../services/findings/reconcileSiteAnalysis';
import { fakeDb } from './helpers/fakeDrizzle';

const LINKS = 'Links to Sources';
const AUTHOR = 'Author Info';
const SITE = siteTarget('https://example.com');
const urlOf = (path: string) => `https://example.com${path}`;
const printOf = (metric: string) => fingerprint(ruleForChecklistMetric(metric)!.id, SITE);

const finding = (metric: string, status: string) =>
  fakeDb.seed(findings, {
    userId: 'u1',
    ownerKey: 'domain:d1',
    ruleId: ruleForChecklistMetric(metric)!.id,
    fingerprint: printOf(metric),
    targetKey: targetKey(SITE),
    status,
    severity: 'high',
    lastSeenAt: new Date('2026-12-01T00:00:00Z'),
  });
const stored = (metric: string) =>
  fakeDb.rows(findings).find((r) => r.fingerprint === printOf(metric));

/** A page of the re-scan, with the problems of its report before and after. */
function rescanned(path: string, before: string[], after: string[] | 'failed') {
  const old = `old${path}`;
  fakeDb.seed(analysisReports, { id: old, status: 'complete', problems: before });
  if (after !== 'failed') {
    fakeDb.seed(analysisReports, { id: `new${path}`, status: 'complete', problems: after });
  }
  fakeDb.seed(siteAnalysisPages, {
    siteAnalysisId: 'sa1',
    url: urlOf(path),
    status: 'complete',
    // The worker gives a page without a new result its old report back.
    analysisReportId: after === 'failed' ? old : `new${path}`,
  });
  return { url: urlOf(path), before: { reportId: old } };
}

const run = (...pages: ReturnType<typeof rescanned>[]) => {
  fakeDb.seed(siteAnalyses, {
    id: 'sa1',
    userId: 'u1',
    domainId: 'd1',
    kind: 'rescan',
    status: 'complete',
    failedPages: 0,
    rescanOf: { baseRunId: 'sa0', baseScore: 80, issue: null, pages },
  });
  return reconcileSiteAnalysisFindings('sa1');
};

beforeEach(() => {
  fakeDb.reset();
  deleteCachedFixPlan('sa1');
});

describe('a re-scan that gave no result', () => {
  it.each(['verified', 'fixed_pending', 'open'])(
    'leaves a finding that is %s as it is',
    async (status) => {
      finding(LINKS, status);
      const before = { ...stored(LINKS) };
      const result = await run(rescanned('/a', [LINKS], 'failed'));
      expect(stored(LINKS)).toEqual(before);
      expect(result?.regressed ?? []).toEqual([]);
    },
  );

  it('opens and closes nothing, also for a copied page', async () => {
    finding(AUTHOR, 'verified');
    fakeDb.seed(analysisReports, { id: 'copied', status: 'complete', problems: [AUTHOR] });
    fakeDb.seed(siteAnalysisPages, {
      siteAnalysisId: 'sa1',
      url: urlOf('/copied'),
      status: 'complete',
      analysisReportId: 'copied',
    });
    await run(rescanned('/a', [LINKS], 'failed'));
    expect(stored(AUTHOR)?.status).toBe('verified');
    expect(stored(LINKS)).toBeUndefined();
  });
});

describe('a re-scan with a result for one of two pages', () => {
  it('takes only the problems that a new result shows', async () => {
    finding(LINKS, 'verified');
    finding(AUTHOR, 'verified');
    await run(rescanned('/a', [LINKS], 'failed'), rescanned('/b', [], [AUTHOR]));
    expect(stored(LINKS)?.status).toBe('verified');
    expect(stored(AUTHOR)?.status).toBe('regressed');
  });

  it('counts a problem that the failed page and a new result share', async () => {
    finding(LINKS, 'verified');
    await run(rescanned('/a', [LINKS], 'failed'), rescanned('/b', [], [LINKS]));
    expect(stored(LINKS)?.status).toBe('regressed');
  });

  it('keeps a finding open that the failed page had, and closes a fixed one', async () => {
    finding(LINKS, 'open');
    finding(AUTHOR, 'open');
    await run(rescanned('/a', [LINKS], 'failed'), rescanned('/b', [AUTHOR], []));
    expect(stored(LINKS)?.status).toBe('open');
    expect(stored(AUTHOR)?.status).toBe('verified');
  });
});

it('a re-scan with new results changes findings as before', async () => {
  finding(LINKS, 'open');
  finding(AUTHOR, 'verified');
  await run(rescanned('/a', [LINKS], [AUTHOR]));
  expect(stored(LINKS)?.status).toBe('verified');
  expect(stored(AUTHOR)?.status).toBe('regressed');
});
