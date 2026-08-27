import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

const { mockListHelpMetricKeys, mockGetArticleByMetricKey } = vi.hoisted(() => ({
  mockListHelpMetricKeys: vi.fn(),
  mockGetArticleByMetricKey: vi.fn(),
}));

vi.mock('../storage', () => ({
  storage: {
    listHelpMetricKeys: mockListHelpMetricKeys,
    getArticleByMetricKey: mockGetArticleByMetricKey,
  },
}));

vi.mock('../auth', () => ({
  authenticateToken: (_req: any, _res: any, next: any) => next(),
  requireCmsAccess: (_req: any, _res: any, next: any) => next(),
}));

import articlesRouter from '../routes/articles';

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use(articlesRouter);
  return app;
}

describe('GET /api/help/keys', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns the published metric keys', async () => {
    mockListHelpMetricKeys.mockResolvedValue(['Heading Structure', 'Schema Markup']);

    const res = await request(makeApp()).get('/api/help/keys');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ keys: ['Heading Structure', 'Schema Markup'] });
    expect(res.headers['cache-control']).toContain('max-age=3600');
  });

  it('does not shadow, and is not shadowed by, /api/help/:metricKey', async () => {
    mockListHelpMetricKeys.mockResolvedValue(['Schema Markup']);
    mockGetArticleByMetricKey.mockResolvedValue({
      title: 'Schema Markup',
      slug: 'schema-markup',
      content: '<p>body</p>',
      excerpt: null,
    });

    const keysRes = await request(makeApp()).get('/api/help/keys');
    const metricRes = await request(makeApp()).get('/api/help/Schema%20Markup');

    // The literal route wins for 'keys' and never reaches the param handler.
    expect(keysRes.body).toEqual({ keys: ['Schema Markup'] });
    expect(mockGetArticleByMetricKey).not.toHaveBeenCalledWith('keys');
    // The param route still resolves for real metric keys.
    expect(metricRes.status).toBe(200);
    expect(metricRes.body.slug).toBe('schema-markup');
  });

  it('returns 500 when the store throws', async () => {
    mockListHelpMetricKeys.mockRejectedValue(new Error('db down'));

    const res = await request(makeApp()).get('/api/help/keys');

    expect(res.status).toBe(500);
  });
});
