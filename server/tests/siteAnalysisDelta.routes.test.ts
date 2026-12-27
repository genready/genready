import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

/** The comparison with the run before, when a page gave no result in one of the two. */
vi.mock('drizzle-orm', async () => ({
  ...(await vi.importActual<object>('drizzle-orm')),
  ...(await import('./helpers/fakeDrizzle')).fakeOperators,
}));
vi.mock('../db', async () => ({ db: (await import('./helpers/fakeDrizzle')).fakeDb.db }));
vi.mock('../auth', () => ({
  authenticateToken: (_req: any, _res: any, next: any) => next(),
  optionalAuthenticateToken: (_req: any, _res: any, next: any) => next(),
}));
const { readable } = vi.hoisted(() => ({ readable: vi.fn() }));
vi.mock('../services/domainService', () => ({
  getReadableDomain: vi.fn(),
  getReadableSiteAnalysis: readable,
  getOwnedSiteAnalysis: vi.fn(),
  getDomain: vi.fn(),
}));
vi.mock('@shared/scoring', async (original) => ({
  ...(await original<object>()),
  calculateDetailedContentScore: () => ({ overall: 5 }),
}));
// Each report names its issues itself.
vi.mock('../services/fixChecklistService', () => ({
  generateFixChecklist: (report: any) =>
    (report.deterministicData?.metrics ?? ['Empty Report']).map((metric: string) => ({
      severity: 'high',
      category: 'content',
      metric,
      problem: '',
      fix: '',
    })),
}));

import { siteAnalyses, siteAnalysisPages } from '@shared/schemas/domains';
import { analysisReports } from '@shared/schemas/reports';
import domainsRouter from '../routes/domains';
import { clearIssueCountsCache } from '../services/issueCountsCache';
import { fakeDb } from './helpers/fakeDrizzle';

type PageResult = { score: number; metrics: string[] } | 'failed';

function seedRun(id: string, overall: number, pages: Record<string, PageResult>) {
  const run = fakeDb.seed(siteAnalyses, {
    id,
    domainId: 'd1',
    status: 'complete',
    completedAt: new Date(),
    sections: null,
    aggregateScores: { overall, content: overall, crawlability: overall },
  });
  for (const [path, page] of Object.entries(pages)) {
    const failed = page === 'failed';
    const report = fakeDb.seed(analysisReports, {
      status: failed ? 'failed' : 'complete',
      finalScores: failed ? null : { overall: page.score },
      deterministicData: failed ? null : { metrics: page.metrics },
    });
    fakeDb.seed(siteAnalysisPages, {
      siteAnalysisId: id,
      url: `https://example.com${path}`,
      pageType: 'informational',
      status: failed ? 'failed' : 'complete',
      analysisReportId: report.id,
    });
  }
  return run;
}

const deltaOf = async (run: unknown) => {
  readable.mockResolvedValue({ run, access: 'owner' });
  const app = express().use(domainsRouter);
  return (await request(app).get('/api/site-analyses/now/delta')).body.delta;
};

const a = { score: 80, metrics: ['Dates'] };
const b = { score: 60, metrics: ['Authors'] };

beforeEach(() => {
  fakeDb.reset();
  clearIssueCountsCache();
});

describe('GET /api/site-analyses/:id/delta', () => {
  it('claims no fix for the issues of a page that failed now', async () => {
    seedRun('before', 70, { '/a': a, '/b': b });
    const delta = await deltaOf(seedRun('now', 80, { '/a': a, '/b': 'failed' }));

    expect(delta.issues).toMatchObject({ resolved: [], newlyRaised: [], worsened: [] });
    expect(delta.pages).toMatchObject({ regressed: [], improved: [], unchanged: 1 });
  });

  it('reports no new issue for a page that failed in the run before', async () => {
    seedRun('before', 80, { '/a': a, '/b': 'failed' });
    const delta = await deltaOf(seedRun('now', 70, { '/a': a, '/b': b }));

    expect(delta.issues).toMatchObject({ resolved: [], newlyRaised: [], worsened: [] });
  });

  it('still compares the pages that both runs scanned', async () => {
    seedRun('before', 70, { '/a': a, '/b': b, '/c': 'failed' });
    const fixed = { score: 90, metrics: [] };
    const delta = await deltaOf(seedRun('now', 85, { '/a': a, '/b': fixed, '/c': b }));

    expect(delta.issues.resolved).toEqual([{ metric: 'Authors', delta: -1 }]);
    expect(delta.pages.improved).toHaveLength(1);
  });
});
