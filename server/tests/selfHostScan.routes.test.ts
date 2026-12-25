import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

/**
 * A self-hosted copy starts no scan and no request to another server for a
 * visitor without an account. The cloud keeps its 3 scans a day.
 */

const h = vi.hoisted(() => ({
  user: null as null | { id: string; plan: string; role: string },
  createReport: vi.fn(async () => ({ id: 'job-1' })),
  countAnonymous: vi.fn(async () => 1),
  getReport: vi.fn(),
  validateURL: vi.fn(async (url: string) => ({ isValid: true, sanitizedUrl: url })),
  startWorker: vi.fn(),
  capture: vi.fn(async () => '/uploads/screenshots/new.png'),
  fetchRobots: vi.fn(async () => ({ status: 404, finalUrl: '', body: '' })),
}));

vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../storage', () => ({
  storage: {
    incrementAnonymousScan: h.countAnonymous,
    createAnalysisReport: h.createReport,
    getAnalysisReport: h.getReport,
    updateAnalysisReport: vi.fn(),
    getUser: vi.fn(async () => ({ plan: 'free', role: 'admin' })),
  },
}));
vi.mock('../utils/urlSecurity', () => ({
  validateURL: h.validateURL,
  logSuspiciousURL: vi.fn(),
}));
vi.mock('../workers/analysisWorker', () => ({
  startAnalysisWorker: h.startWorker,
  captureScreenshot: h.capture,
}));
vi.mock('../workers/analysis/contentHashService', () => ({
  findScreenshotForContent: vi.fn(async () => null),
}));
vi.mock('../services/findings/verifyService', () => ({ defaultFetcher: h.fetchRobots }));
vi.mock('../services/ai', () => ({ aiService: {} }));
vi.mock('../services/pdfRender', () => ({ renderPdf: vi.fn() }));
vi.mock('../services/usageService', async (original) => ({
  ...(await original<object>()),
  countTodayNonCachedReports: async () => 0,
}));
vi.mock('../services/domainService', () => ({
  getDomain: vi.fn(),
  listDomainsForUser: vi.fn(async () => []),
}));
vi.mock('../auth', async () => {
  const { withOwnerAccount } = await import('./helpers/fakeAccount');
  const attach = (req: any, _res: any, next: any) => {
    if (h.user) withOwnerAccount(req, h.user);
    next();
  };
  return { authenticateToken: attach, optionalAuthenticateToken: attach, requireAdmin: attach };
});

import reportsRouter from '../routes/reports';
import fixFilesRouter from '../routes/fixFiles';
import supportRouter from '../routes/support';
import { clearRobotsCache } from '../services/findings/reportArtifacts';

const app = express();
app.use(express.json());
app.use(reportsRouter);
app.use(fixFilesRouter);
app.use(supportRouter);

const REPORT_ID = '22222222-2222-4222-8222-222222222222';
const REPORT = {
  id: REPORT_ID,
  userId: 'owner-1',
  status: 'complete',
  url: 'https://example.com/',
  finalScores: { overall: 80 },
  screenshotUrl: null,
};
const SIGN_IN = { code: 'SIGN_IN_REQUIRED', message: 'Sign in to scan a page.' };

beforeEach(() => {
  vi.clearAllMocks();
  clearRobotsCache();
  h.user = null;
  h.getReport.mockResolvedValue({ ...REPORT });
  vi.stubEnv('SELF_HOSTED', '1');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const scan = () => request(app).post('/api/analyze').send({ url: 'https://example.com/' });
const screenshot = () => request(app).post(`/api/report/${REPORT_ID}/screenshot`).send({});
const fixFiles = () => request(app).get(`/api/report/${REPORT_ID}/fix-files`);
const support = () =>
  request(app).post('/api/support').send({
    name: 'Jane',
    email: 'jane@example.com',
    subject: 'A question',
    message: 'This is a long enough message for the form.',
  });

describe('a visitor without an account in a self-hosted copy', () => {
  it('cannot scan: 401, no row, no count, and no look-up of the address', async () => {
    const res = await scan();
    expect(res.status).toBe(401);
    expect(res.body).toEqual(SIGN_IN);
    expect(h.createReport).not.toHaveBeenCalled();
    expect(h.countAnonymous).not.toHaveBeenCalled();
    expect(h.validateURL).not.toHaveBeenCalled();
    expect(h.startWorker).not.toHaveBeenCalled();
  });

  it('opens a shared report', async () => {
    const res = await request(app).get(`/api/report/${REPORT_ID}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: REPORT_ID, url: 'https://example.com/' });
  });

  it('starts no screenshot, but sees one that exists', async () => {
    const res = await screenshot();
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('SIGN_IN_REQUIRED');
    expect(h.capture).not.toHaveBeenCalled();
    h.getReport.mockResolvedValue({ ...REPORT, screenshotUrl: '/uploads/screenshots/a.png' });
    expect((await screenshot()).body.screenshotUrl).toBe('/uploads/screenshots/a.png');
  });

  it('starts no request to the scanned site for the fix files', async () => {
    const res = await fixFiles();
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('SIGN_IN_REQUIRED');
    expect(h.fetchRobots).not.toHaveBeenCalled();
  });

  it('cannot send the support form to us', async () => {
    const fetchSpy = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubEnv('RESEND_API_KEY', 'not-a-real-key');
    expect((await support()).status).toBe(404);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('a user of a self-hosted copy', () => {
  beforeEach(() => {
    h.user = { id: 'user-1', plan: 'selfhost', role: 'user' };
  });

  it('scans, gets a screenshot and the fix files', async () => {
    expect((await scan()).status).toBe(200);
    expect(h.createReport).toHaveBeenCalledTimes(1);
    expect((await screenshot()).body.screenshotUrl).toBe('/uploads/screenshots/new.png');
    expect((await fixFiles()).status).toBe(200);
  });
});

describe('a visitor without an account in the cloud', () => {
  beforeEach(() => vi.stubEnv('SELF_HOSTED', '0'));

  it('scans, gets a screenshot and the locked fix files', async () => {
    expect((await scan()).status).toBe(200);
    expect(h.countAnonymous).toHaveBeenCalledTimes(1);
    expect((await screenshot()).body.screenshotUrl).toBe('/uploads/screenshots/new.png');
    const files = await fixFiles();
    expect(files.status).toBe(200);
    expect(files.body.locked).toBe(true);
    expect(h.fetchRobots).toHaveBeenCalled();
  });

  it('is refused after 3 scans a day', async () => {
    h.countAnonymous.mockResolvedValueOnce(3).mockResolvedValueOnce(4);
    expect((await scan()).status).toBe(200);
    const res = await scan();
    expect(res.status).toBe(429);
    expect(res.body.reason).toBe('anon_daily_cap');
  });
});
