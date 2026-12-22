import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { withOwnerAccount } from './helpers/fakeAccount';

/**
 * Security audit run-1: POST /api/analyze/semantic runs an LLM call on the
 * operator's Gemini/Groq key for any content up to the body limit. Only the
 * admin page uses it, so only admins may call it (like the sibling
 * /api/settings AI test route).
 */

const h = vi.hoisted(() => ({
  role: 'user' as string,
  performSemanticAnalysis: vi.fn(async () => ({ summary: 'ok' })),
}));

vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../storage', () => ({ storage: {} }));
vi.mock('../workers/analysisWorker', () => ({
  startAnalysisWorker: vi.fn(),
  captureScreenshot: vi.fn(),
}));
vi.mock('../services/ai', () => ({
  aiService: { performSemanticAnalysis: h.performSemanticAnalysis },
}));
vi.mock('../services/pdfRender', () => ({ renderPdf: vi.fn() }));
vi.mock('../auth', () => ({
  authenticateToken: (req: any, _res: any, next: any) => {
    withOwnerAccount(req, { id: 'u-1', role: h.role });
    next();
  },
  optionalAuthenticateToken: (_req: any, _res: any, next: any) => next(),
  // Stands in for the real requireAdmin, which re-reads the role from the DB.
  requireAdmin: (req: any, res: any, next: any) =>
    req.user?.role === 'admin'
      ? next()
      : res.status(403).json({ message: 'Admin access required' }),
}));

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

describe('POST /api/analyze/semantic', () => {
  it('refuses a signed-in user who is not an admin, before any LLM call', async () => {
    h.role = 'user';
    const res = await request(await app())
      .post('/api/analyze/semantic')
      .send({ content: 'some page text' });
    expect(res.status).toBe(403);
    expect(h.performSemanticAnalysis).not.toHaveBeenCalled();
  });

  it('still runs the analysis for an admin', async () => {
    h.role = 'admin';
    const res = await request(await app())
      .post('/api/analyze/semantic')
      .send({ content: 'some page text' });
    expect(res.status).toBe(200);
    expect(h.performSemanticAnalysis).toHaveBeenCalledWith('some page text', 'semantic_summary');
  });
});
