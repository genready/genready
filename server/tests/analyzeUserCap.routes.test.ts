import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

/**
 * Security audit run-3 (low): the signed-in daily fair-use cap (30 for Free)
 * was read, then the report was inserted, with nothing between. Parallel
 * requests all saw the same count and all passed.
 */

const h = vi.hoisted(() => ({ rows: 0 }));
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../storage', () => ({
  storage: {
    createAnalysisReport: vi.fn(async () => {
      await tick();
      h.rows += 1;
      return { id: `job-${h.rows}` };
    }),
  },
}));
vi.mock('../services/usageService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/usageService')>()),
  resolveEffectivePlan: () => 'free',
  countTodayNonCachedReports: async () => {
    await tick();
    return h.rows;
  },
}));
vi.mock('../services/unlockService', () => ({
  isUnlockedForUser: vi.fn(),
  ensureUnlockForScan: vi.fn(async () => ({ unlocked: false, granted: false })),
  countGrantsThisMonth: vi.fn(),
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
  optionalAuthenticateToken: (req: any, _res: any, next: any) => {
    req.user = { id: 'user-1', plan: 'free', role: 'user' };
    next();
  },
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
  h.rows = 27;
});

describe('POST /api/analyze signed-in daily cap', () => {
  it('lets only the 3 scans left of 10 parallel requests through', async () => {
    const server = await app();
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        request(server).post('/api/analyze').send({ url: 'https://example.com/' }),
      ),
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(3);
    expect(results.filter((r) => r.status === 429)).toHaveLength(7);
    expect(h.rows).toBe(30);
  });
});
