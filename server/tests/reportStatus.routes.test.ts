import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

/**
 * The web app's polling endpoint. Reports are readable by link, so anyone may
 * poll any report's status; the owner's user id must not ride along.
 */

const { mockGetReportStatus } = vi.hoisted(() => ({ mockGetReportStatus: vi.fn() }));

vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../storage', () => ({ storage: { getAnalysisReportStatus: mockGetReportStatus } }));
vi.mock('../workers/analysisWorker', () => ({
  startAnalysisWorker: vi.fn(),
  captureScreenshot: vi.fn(),
}));
vi.mock('../services/ai', () => ({ aiService: {} }));
vi.mock('../services/pdfRender', () => ({ renderPdf: vi.fn() }));
vi.mock('../auth', () => ({
  authenticateToken: (_req: any, _res: any, next: any) => next(),
  optionalAuthenticateToken: (_req: any, _res: any, next: any) => next(),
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
    expect(res.body).toEqual({ id: REPORT_ID, status: 'processing', url: 'https://example.com/' });
    expect(JSON.stringify(res.body)).not.toContain('owner-1');
  });
});
