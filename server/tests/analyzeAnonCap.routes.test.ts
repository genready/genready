import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { ANON_SCANS_PER_DAY_PER_IP } from '@shared/plans';

/**
 * Visitors without an account get ANON_SCANS_PER_DAY_PER_IP scans a day.
 * The count was keyed by IP + User-Agent, so a new User-Agent on each request
 * gave a fresh count. It was also read before it was written, so parallel
 * requests all saw the same count and all passed.
 */

const h = vi.hoisted(() => ({ counts: new Map<string, number>() }));

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../storage', () => ({
  storage: {
    getAnonymousScanCount: async (key: string) => {
      await tick();
      return h.counts.get(key) ?? 0;
    },
    incrementAnonymousScan: async (key: string) => {
      await tick();
      const next = (h.counts.get(key) ?? 0) + 1;
      h.counts.set(key, next);
      return next;
    },
    createAnalysisReport: vi.fn(async () => ({ id: 'job-1' })),
  },
}));
vi.mock('../utils/urlSecurity', () => ({
  validateURL: async (url: string) => ({ isValid: true, sanitizedUrl: url }),
  logSuspiciousURL: vi.fn(),
}));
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

async function app() {
  const { default: router } = await import('../routes/reports');
  const server = express();
  server.use(express.json());
  server.use(router);
  return server;
}

beforeEach(() => {
  h.counts.clear();
});

describe('POST /api/analyze anonymous daily cap', () => {
  it('counts every User-Agent from one IP together', async () => {
    const server = await app();
    const statuses: number[] = [];
    for (let i = 0; i < ANON_SCANS_PER_DAY_PER_IP + 1; i++) {
      const res = await request(server)
        .post('/api/analyze')
        .set('User-Agent', `bot-${i}`)
        .send({ url: 'https://example.com/' });
      statuses.push(res.status);
    }
    expect(statuses).toEqual([...Array(ANON_SCANS_PER_DAY_PER_IP).fill(200), 429]);
  });

  it('lets only 3 of 8 parallel requests through', async () => {
    const server = await app();
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        request(server).post('/api/analyze').send({ url: 'https://example.com/' }),
      ),
    );
    expect(ANON_SCANS_PER_DAY_PER_IP).toBe(3);
    expect(results.filter((r) => r.status === 200)).toHaveLength(ANON_SCANS_PER_DAY_PER_IP);
  });
});
