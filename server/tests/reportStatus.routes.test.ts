import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

/**
 * The web app's polling endpoint. Reports are readable by link, so anyone may
 * poll any report's status; the owner's user id must not ride along.
 */

const { mockGetReportStatus, mockGetQueuePlace } = vi.hoisted(() => ({
  mockGetReportStatus: vi.fn(),
  mockGetQueuePlace: vi.fn(),
}));

vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../storage', () => ({ storage: { getAnalysisReportStatus: mockGetReportStatus } }));
vi.mock('../workers/analysisWorker', () => ({
  startAnalysisWorker: vi.fn(),
  captureScreenshot: vi.fn(),
}));
vi.mock('../workers/analysis/queuePlace', () => ({ getQueuePlace: mockGetQueuePlace }));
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

  it('tells a queued scan its place in line and when it should start', async () => {
    const createdAt = new Date('2026-11-18T12:00:00Z');
    mockGetReportStatus.mockResolvedValue({ id: REPORT_ID, status: 'queued', createdAt });
    mockGetQueuePlace.mockResolvedValue({ position: 4, estimatedStartSeconds: 24 });

    const res = await request(await app()).get(`/api/report/${REPORT_ID}/status`);

    expect(res.status).toBe(200);
    expect(res.body.queue).toEqual({ position: 4, estimatedStartSeconds: 24 });
    expect(mockGetQueuePlace).toHaveBeenCalledWith({ id: REPORT_ID, createdAt });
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
