import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

/**
 * The web app's polling endpoint. Reports are readable by link, so anyone may
 * poll any report's status; the owner's user id must not ride along.
 */

const { mockGetReportStatus, mockGetQueuePlace, viewer } = vi.hoisted(() => ({
  mockGetReportStatus: vi.fn(),
  mockGetQueuePlace: vi.fn(),
  /** Who asks. Empty: a person without an account. */
  viewer: { current: {} as { user?: object; account?: object } },
}));

vi.mock('../db', () => ({ db: {}, pool: {} }));
const {
  mockGetUserReports,
  mockGetReport,
  mockUpdateReport,
  mockCaptureScreenshot,
  mockFindScreenshot,
} = vi.hoisted(() => ({
  mockGetUserReports: vi.fn(async () => ({ reports: [], total: 0 })),
  mockGetReport: vi.fn(),
  mockUpdateReport: vi.fn(),
  mockCaptureScreenshot: vi.fn(),
  mockFindScreenshot: vi.fn(),
}));
vi.mock('../storage', () => ({
  storage: {
    getAnalysisReportStatus: mockGetReportStatus,
    getUserReports: mockGetUserReports,
    getAnalysisReport: mockGetReport,
    updateAnalysisReport: mockUpdateReport,
  },
}));
vi.mock('../workers/analysisWorker', () => ({
  startAnalysisWorker: vi.fn(),
  captureScreenshot: mockCaptureScreenshot,
}));
vi.mock('../workers/analysis/contentHashService', () => ({
  findScreenshotForContent: mockFindScreenshot,
}));
vi.mock('../workers/analysis/queuePlace', () => ({ getQueuePlace: mockGetQueuePlace }));
vi.mock('../services/ai', () => ({ aiService: {} }));
vi.mock('../services/pdfRender', () => ({ renderPdf: vi.fn() }));
vi.mock('../auth', () => ({
  authenticateToken: (_req: any, _res: any, next: any) => next(),
  optionalAuthenticateToken: (req: any, _res: any, next: any) => {
    Object.assign(req, viewer.current);
    next();
  },
  requireAdmin: (_req: any, _res: any, next: any) => next(),
}));

const REPORT_ID = '22222222-2222-4222-8222-222222222222';

async function app() {
  const { default: router } = await import('../routes/reports');
  const server = express();
  server.use(express.json());
  server.use(router);
  return server;
}

beforeEach(() => {
  vi.clearAllMocks();
  viewer.current = {};
});

describe('GET /api/report/:jobId/status', () => {
  it("does not reveal the owner's user id", async () => {
    mockGetReportStatus.mockResolvedValue({
      id: REPORT_ID,
      userId: 'owner-1',
      status: 'processing',
      url: 'https://example.com/',
    });

    const res = await request(await app()).get(`/api/report/${REPORT_ID}/status`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      id: REPORT_ID,
      status: 'processing',
      url: 'https://example.com/',
      isOwner: false,
    });
    expect(JSON.stringify(res.body)).not.toContain('owner-1');
  });

  // The app shows a report in its own layout only to the account that has it.
  describe('isOwner', () => {
    const as = (id: string, ownerId: string, role = 'user') => ({
      user: { id, role },
      account: { actorId: id, ownerId },
    });
    it.each([
      ['the owner', as('owner-1', 'owner-1'), 'owner-1', true],
      ['a member of the team of the owner', as('member-1', 'owner-1'), 'owner-1', true],
      ['another account', as('other-1', 'other-1'), 'owner-1', false],
      ['an admin', as('admin-1', 'admin-1', 'admin'), 'owner-1', false],
      ['a person without an account', {}, 'owner-1', false],
      ['an account, for a report without an owner', as('u-1', 'u-1'), null, false],
      ['nobody, for a report without an owner', {}, null, false],
    ])('%s', async (_who, who, userId, isOwner) => {
      viewer.current = who;
      mockGetQueuePlace.mockResolvedValue(undefined);
      for (const status of ['queued', 'complete']) {
        mockGetReportStatus.mockResolvedValue({
          id: REPORT_ID,
          userId,
          status,
          createdAt: new Date(),
        });
        const res = await request(await app()).get(`/api/report/${REPORT_ID}/status`);
        expect(res.body.isOwner, status).toBe(isOwner);
        expect(res.body).not.toHaveProperty('userId');
      }
    });
  });

  // After a Google sign-in the scans of the browser session have no owner yet.
  describe('isOwner of a scan from before the sign-in', () => {
    const account = {
      user: { id: 'u-1', role: 'user' },
      account: { actorId: 'u-1', ownerId: 'u-1' },
    };
    it.each([
      ['the same browser, signed in', account, null, 's-1', 's-1', true],
      ['the same browser without an account', {}, null, 's-1', 's-1', false],
      ['another browser', account, null, 's-1', 's-2', false],
      ['no session id in the request', account, null, 's-1', undefined, false],
      ['no session id in the report', account, null, null, 's-1', false],
      ['an empty session id on both sides', account, null, '', '', false],
      ['no session id on both sides', account, null, null, undefined, false],
      ['a report of another account', account, 'owner-1', 's-1', 's-1', false],
    ])('%s', async (_name, who, userId, sessionId, sent, isOwner) => {
      viewer.current = who;
      const report = { id: REPORT_ID, status: 'complete', url: 'https://example.com/' };
      mockGetReportStatus.mockResolvedValue({ ...report, userId, sessionId });

      const get = request(await app()).get(`/api/report/${REPORT_ID}/status`);
      const res = await (sent === undefined ? get : get.set('x-session-id', sent));

      // The whole answer: neither the owner nor the session id is in it.
      expect(res.body).toEqual({ ...report, isOwner });
    });
  });

  it('tells a queued scan its place in line and when it should start', async () => {
    const createdAt = new Date('2026-11-18T12:00:00Z');
    mockGetReportStatus.mockResolvedValue({ id: REPORT_ID, status: 'queued', createdAt });
    mockGetQueuePlace.mockResolvedValue({ position: 4, estimatedStartSeconds: 24 });

    const res = await request(await app()).get(`/api/report/${REPORT_ID}/status`);

    expect(res.status).toBe(200);
    expect(res.body.queue).toEqual({ position: 4, estimatedStartSeconds: 24 });
    expect(mockGetQueuePlace).toHaveBeenCalledWith({ id: REPORT_ID });
  });

  it('adds no queue place to a scan that is running', async () => {
    mockGetReportStatus.mockResolvedValue({ id: REPORT_ID, status: 'processing' });

    const res = await request(await app()).get(`/api/report/${REPORT_ID}/status`);

    expect(res.body.queue).toBeUndefined();
    expect(mockGetQueuePlace).not.toHaveBeenCalled();
  });

  it('still answers the status when the queue place cannot be read', async () => {
    mockGetReportStatus.mockResolvedValue({
      id: REPORT_ID,
      status: 'queued',
      createdAt: new Date(),
    });
    mockGetQueuePlace.mockRejectedValue(new Error('db down'));

    const res = await request(await app()).get(`/api/report/${REPORT_ID}/status`);

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('queued');
    expect(res.body.queue).toBeUndefined();
  });
});

// limit=-1 reached Postgres as LIMIT -1 (a 500), and limit=100000 returned the
// whole history in one response.
describe('GET /api/my-reports', () => {
  it.each([
    ['-1', 1],
    ['100000', 100],
    ['abc', 20],
  ])('clamps limit=%s to %i', async (limit, expected) => {
    const res = await request(await app())
      .get(`/api/my-reports?limit=${limit}&offset=-5`)
      .set('x-session-id', 's-1');

    expect(res.status).toBe(200);
    expect(mockGetUserReports).toHaveBeenCalledWith(
      expect.objectContaining({ limit: expected, offset: 0 }),
    );
  });
});

// A non-UUID id made Postgres throw outside any try block: the request hung
// and the error surfaced only as an unhandled rejection.
describe('GET /api/report/:jobId/events', () => {
  it('refuses an id that is not a UUID, before any query', async () => {
    const res = await request(await app()).get('/api/report/not-a-uuid/events');

    expect(res.status).toBe(400);
    expect(mockGetReport).not.toHaveBeenCalled();
  });
});

// Security audit run-3: this route served a scanned page's unsanitized HTML
// as text/html on the app origin. No client used it, so it is gone.
describe('GET /api/report/:jobId/cleaned-html', () => {
  it('does not serve scraped HTML as a document', async () => {
    mockGetReport.mockResolvedValue({
      id: REPORT_ID,
      cleanedHtml: '<h1><img src=x onerror=alert(1)></h1>',
    });

    const res = await request(await app()).get(`/api/report/${REPORT_ID}/cleaned-html`);

    expect(res.status).toBe(404);
    expect(res.text).not.toContain('onerror');
  });
});

// Security audit run-3: a cached clone of a report without a screenshot asked
// for a new paid capture per clone. Reports of the same unchanged page (same
// URL and content hash) now share one screenshot and one capture.
describe('POST /api/report/:jobId/screenshot', () => {
  const clone = {
    id: REPORT_ID,
    url: 'https://a.test/',
    status: 'complete',
    contentHash: 'h1',
    screenshotUrl: null,
  };

  it('takes no picture for a report without a result', async () => {
    mockGetReport.mockResolvedValue({ ...clone, status: 'failed', contentHash: null });

    const res = await request(await app()).post(`/api/report/${REPORT_ID}/screenshot`);

    expect(res.body).toEqual({ screenshotUrl: null, cached: false });
    expect(mockCaptureScreenshot).not.toHaveBeenCalled();
  });

  it('reuses the screenshot of another report of the same unchanged page', async () => {
    mockGetReport.mockResolvedValue(clone);
    mockFindScreenshot.mockResolvedValue('/uploads/screenshots/source.png');

    const res = await request(await app()).post(`/api/report/${REPORT_ID}/screenshot`);

    expect(res.body).toEqual({ screenshotUrl: '/uploads/screenshots/source.png', cached: true });
    expect(mockFindScreenshot).toHaveBeenCalledWith('https://a.test/', 'h1');
    expect(mockUpdateReport).toHaveBeenCalledWith(REPORT_ID, {
      screenshotUrl: '/uploads/screenshots/source.png',
    });
    expect(mockCaptureScreenshot).not.toHaveBeenCalled();
  });

  it('captures once per page content, not once per report', async () => {
    mockGetReport.mockResolvedValue(clone);
    mockFindScreenshot.mockResolvedValue(null);
    mockCaptureScreenshot.mockResolvedValue(null);

    await request(await app()).post(`/api/report/${REPORT_ID}/screenshot`);

    expect(mockCaptureScreenshot).toHaveBeenCalledWith(
      'https://a.test/',
      REPORT_ID,
      'https://a.test/|h1',
    );
  });

  it('keys an old report without a content hash by its own id', async () => {
    mockGetReport.mockResolvedValue({ ...clone, contentHash: null });
    mockCaptureScreenshot.mockResolvedValue(null);

    await request(await app()).post(`/api/report/${REPORT_ID}/screenshot`);

    expect(mockFindScreenshot).not.toHaveBeenCalled();
    expect(mockCaptureScreenshot).toHaveBeenCalledWith('https://a.test/', REPORT_ID, REPORT_ID);
  });
});
