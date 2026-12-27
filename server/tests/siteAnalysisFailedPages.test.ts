import { beforeEach, describe, expect, it, vi } from 'vitest';

/** A site run with pages that gave no result, on the in-memory database. */
vi.mock('drizzle-orm', async () => ({
  ...(await vi.importActual<object>('drizzle-orm')),
  ...(await import('./helpers/fakeDrizzle')).fakeOperators,
}));
vi.mock('../db', async () => {
  const { fakeDb } = await import('./helpers/fakeDrizzle');
  const execute = async () => undefined;
  return { db: Object.assign(Object.create(fakeDb.db), { execute }) };
});

const mocks = vi.hoisted(() => ({
  runJob: vi.fn(),
  emit: vi.fn(),
  completedEmail: vi.fn(async () => undefined),
  notScannedEmail: vi.fn(async () => undefined),
  siteChecks: vi.fn(async () => null),
  reconcile: vi.fn(async () => null),
  regressionEmail: vi.fn(async () => undefined),
}));
vi.mock('../workers/analysisWorker', () => ({ runAnalysisJobAndWait: mocks.runJob }));
vi.mock('../events/siteAnalysisEvents', () => ({ emitUpdate: mocks.emit }));
vi.mock('../services/emailNotifications', () => ({
  sendSiteAnalysisCompletedEmail: mocks.completedEmail,
  sendSiteNotScannedEmail: mocks.notScannedEmail,
}));
vi.mock('../services/siteChecks', () => ({ computeSiteChecks: mocks.siteChecks }));
vi.mock('../services/findings/reconcileSiteAnalysis', () => ({
  reconcileSiteAnalysisFindings: mocks.reconcile,
}));
vi.mock('../services/regressionAlerts', () => ({
  emailSiteRunRegressions: mocks.regressionEmail,
}));
vi.mock('../utils/crawlFetchers', () => ({
  fetchRobotsTxt: vi.fn(async () => ({ content: null, status: 'not_found' })),
}));

import { domains, siteAnalyses, siteAnalysisPages } from '@shared/schemas/domains';
import { analysisReports } from '@shared/schemas/reports';
import { users } from '@shared/schemas/auth';
import { NO_PAGE_SCANNED_MESSAGE } from '@shared/scanResult';
import { run } from '../workers/siteAnalysisWorker';
import { fakeDb } from './helpers/fakeDrizzle';

type Outcome = number | 'gone' | 'failed' | 'cancelled' | 'deleted' | 'throws';

/** What the scan of each page ends with, by its path. A number is its score. */
let outcomes: Record<string, Outcome> = {};

const urlOf = (path: string) => `https://example.com${path}`;
const theRun = () => fakeDb.rows(siteAnalyses)[0] as any;
const pageOf = (path: string) =>
  fakeDb.rows(siteAnalysisPages).find((p) => p.url === urlOf(path)) as any;

function setup(pages: Record<string, Outcome>, over: Record<string, unknown> = {}) {
  outcomes = pages;
  fakeDb.seed(users, { id: 'u1', email: 'owner@example.com' });
  fakeDb.seed(domains, { id: 'd1', userId: 'u1', hostname: 'example.com' });
  fakeDb.seed(siteAnalyses, {
    id: 'sa1',
    userId: 'u1',
    domainId: 'd1',
    kind: 'full',
    status: 'queued',
    sections: null,
    totalPages: Object.keys(pages).length,
    completedPages: 0,
    failedPages: 0,
    ...over,
  });
  for (const path of Object.keys(pages)) addPage(path);
}

const addPage = (path: string, over: Record<string, unknown> = {}) =>
  fakeDb.seed(siteAnalysisPages, {
    siteAnalysisId: 'sa1',
    url: urlOf(path),
    pageType: 'informational',
    sectionId: null,
    status: 'pending',
    analysisReportId: null,
    ...over,
  });

const scores = (overall: number) => ({
  overall,
  content_score: overall,
  crawlability_score: overall,
});

beforeEach(() => {
  fakeDb.reset();
  vi.clearAllMocks();
  mocks.runJob.mockImplementation(async (reportId: string) => {
    const report = fakeDb.rows(analysisReports).find((r) => r.id === reportId)!;
    const outcome = outcomes[new URL(String(report.url)).pathname];
    if (outcome === 'throws') throw new Error('boom');
    if (outcome === 'deleted') {
      fakeDb.rows(analysisReports).splice(fakeDb.rows(analysisReports).indexOf(report), 1);
    } else if (typeof outcome === 'number') {
      Object.assign(report, { status: 'complete', finalScores: scores(outcome) });
    } else if (outcome === 'gone') {
      Object.assign(report, { status: 'failed', errorMessage: 'This page was not found.' });
    } else {
      Object.assign(report, { status: outcome });
    }
  });
});

const tenPages = (last: Outcome) => ({
  ...Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`/p${i}`, 80])),
  '/last': last,
});

describe('the score of a website with pages that gave no result', () => {
  it.each(['failed', 'cancelled', 'deleted', 'throws'] as const)(
    'does not count a page whose scan is %s',
    async (outcome) => {
      setup(tenPages(outcome));
      await run('sa1');

      expect(theRun()).toMatchObject({ status: 'complete', completedPages: 9, failedPages: 1 });
      expect(theRun().aggregateScores).toMatchObject({
        overall: 80,
        content: 80,
        crawlability: 80,
        byType: { informational: { overall: 80, count: 9 } },
      });
      expect(pageOf('/last').status).toBe('failed');
      expect(mocks.emit).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'page_failed', payload: { url: urlOf('/last') } }),
      );
    },
  );

  it('counts a real score in full, also a very low one and a real 0', async () => {
    setup(tenPages(0));
    await run('sa1');
    expect(theRun().aggregateScores.overall).toBeCloseTo(72);
    expect(theRun()).toMatchObject({ completedPages: 10, failedPages: 0 });
  });

  it('gives the site checks only pages with a result', async () => {
    setup({ '/a': 80, '/b': 'failed', '/c': 'gone' });
    await run('sa1');
    const [input] = mocks.siteChecks.mock.calls[0] as any;
    expect(input.pages.map((p: any) => p.url)).toEqual([urlOf('/a')]);
    // robots.txt has an answer for a page that we could not scan. /c does not exist.
    expect(input.unscannedUrls).toEqual([urlOf('/b')]);
  });

  it('tells the owner how many pages failed', async () => {
    setup({ '/a': 80, '/b': 'failed', '/c': 'failed' });
    await run('sa1');
    await vi.waitFor(() => expect(mocks.completedEmail).toHaveBeenCalledTimes(1));
    expect(mocks.completedEmail).toHaveBeenCalledWith(
      expect.objectContaining({ overall: 80, failedPages: 2 }),
    );
  });

  // A run from before this rule has the state "complete" on such a page.
  it('repairs the state of a copied page in a re-scan', async () => {
    setup({ '/a': 90 }, { kind: 'rescan', totalPages: 3, completedPages: 2 });
    fakeDb.seed(analysisReports, { id: 'r-ok', status: 'complete', finalScores: scores(70) });
    fakeDb.seed(analysisReports, { id: 'r-bad', status: 'failed', finalScores: null });
    addPage('/copied', { status: 'complete', analysisReportId: 'r-ok' });
    addPage('/copied-bad', { status: 'complete', analysisReportId: 'r-bad' });
    await run('sa1');

    expect(theRun()).toMatchObject({ completedPages: 2, failedPages: 1 });
    expect(theRun().aggregateScores.overall).toBe(80);
    expect(pageOf('/copied').status).toBe('complete');
    expect(pageOf('/copied-bad').status).toBe('failed');
    expect(mocks.completedEmail).not.toHaveBeenCalled();
  });

  describe('when the re-scan of a page gives no result', () => {
    const rescan = (before: Record<string, unknown>) => {
      const good = Array.from({ length: 9 }, (_, i) => `/p${i}`);
      const rescanOf = {
        baseRunId: 'sa0',
        baseScore: 74,
        issue: null,
        pages: [{ url: urlOf('/weak'), before: { reportId: 'r-weak' } }],
      };
      setup({ '/weak': 'failed' }, { kind: 'rescan', rescanOf, totalPages: 10, completedPages: 9 });
      fakeDb.seed(analysisReports, { id: 'r-good', status: 'complete', finalScores: scores(80) });
      fakeDb.seed(analysisReports, { id: 'r-weak', ...before });
      for (const path of good) addPage(path, { status: 'complete', analysisReportId: 'r-good' });
    };

    it('keeps the last good result in the score and in the issues', async () => {
      rescan({ status: 'complete', finalScores: scores(20) });
      await run('sa1');
      expect(theRun()).toMatchObject({ status: 'complete', completedPages: 10, failedPages: 0 });
      expect(theRun().aggregateScores.overall).toBeCloseTo(74);
      expect(pageOf('/weak')).toMatchObject({ status: 'complete', analysisReportId: 'r-weak' });
    });

    it('leaves the page out when it had no good result before', async () => {
      rescan({ status: 'failed', finalScores: null });
      await run('sa1');
      expect(theRun()).toMatchObject({ completedPages: 9, failedPages: 1 });
      expect(theRun().aggregateScores.overall).toBe(80);
      expect(pageOf('/weak').status).toBe('failed');
    });
  });

  it('leaves a section out when none of its pages gave a result', async () => {
    const section = (signature: string, totalPages: number) => ({
      signature,
      label: signature,
      pageType: 'informational',
      totalPages,
    });
    setup({}, { sections: [section('good', 10), section('bad', 1000)], totalPages: 2 });
    outcomes = { '/good': 80, '/bad': 'failed' };
    addPage('/good', { sectionId: 'good' });
    addPage('/bad', { sectionId: 'bad' });
    await run('sa1');
    expect(theRun().aggregateScores.overall).toBe(80);
    expect(Object.keys(theRun().aggregateScores.bySection)).toEqual(['good']);
  });
});

describe('a run in which every page failed', () => {
  it('ends without a score, with a reason, and compares nothing', async () => {
    setup({ '/a': 'failed', '/b': 'cancelled' });
    await run('sa1');

    expect(theRun()).toMatchObject({
      status: 'failed',
      errorMessage: NO_PAGE_SCANNED_MESSAGE,
      completedPages: 0,
      failedPages: 2,
    });
    expect(theRun().aggregateScores ?? null).toBeNull();
    expect(mocks.emit).toHaveBeenCalledWith(expect.objectContaining({ type: 'failed' }));
    expect(mocks.reconcile).not.toHaveBeenCalled();
    expect(mocks.regressionEmail).not.toHaveBeenCalled();
    expect(mocks.completedEmail).not.toHaveBeenCalled();
    await vi.waitFor(() =>
      expect(mocks.notScannedEmail).toHaveBeenCalledWith({
        to: 'owner@example.com',
        hostname: 'example.com',
        domainId: 'd1',
      }),
    );
  });

  // The weekly limit is free only for a run without a tried page. So reading and
  // deleting the reports during a pause must leave every page in the counts.
  it('still counts the pages whose reports the user deleted during the scan', async () => {
    setup({ '/last': 'failed' }, { status: 'paused', totalPages: 20, completedPages: 19 });
    for (let i = 0; i < 19; i++) {
      addPage(`/p${i}`, { status: 'complete', analysisReportId: `deleted-${i}` });
    }
    await run('sa1');
    expect(theRun()).toMatchObject({ status: 'failed', completedPages: 0, failedPages: 20 });
  });

  it('sends no email for a re-scan', async () => {
    setup({ '/a': 'failed' }, { kind: 'rescan' });
    await run('sa1');
    expect(theRun().status).toBe('failed');
    expect(mocks.notScannedEmail).not.toHaveBeenCalled();
  });
});
