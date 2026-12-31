import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

// Help center measurement rides on the existing /api/events beacon. The two
// help events are schema-checked (their fields feed an admin report, and the
// search text is user input), while every other event keeps its free-form
// data exactly as before.

const { mockTrackEvent, mockGetHelpInsights, authState } = vi.hoisted(() => ({
  mockTrackEvent: vi.fn(),
  mockGetHelpInsights: vi.fn(),
  authState: { user: null as null | { id: string; role: string } },
}));

vi.mock('../db', () => ({ db: {}, pool: {} }));

vi.mock('../services/analyticsService', () => ({
  trackEvent: mockTrackEvent,
  getHelpInsights: mockGetHelpInsights,
  getClientErrorInsights: vi.fn(),
}));

vi.mock('../middleware/securityMiddleware', () => ({
  getClientIp: () => '203.0.113.7',
  handleRateLimitViolation: vi.fn(),
}));

vi.mock('../auth', () => ({
  optionalAuthenticateToken: (_req: any, _res: any, next: any) => next(),
  authenticateToken: (req: any, res: any, next: any) => {
    if (!authState.user) return res.status(401).json({ message: 'Unauthorized' });
    withOwnerAccount(req, authState.user);
    next();
  },
  requireAdmin: (req: any, res: any, next: any) =>
    req.user?.role === 'admin' ? next() : res.status(403).json({ message: 'Forbidden' }),
}));

import analyticsRouter from '../routes/analytics';
import { withOwnerAccount } from './helpers/fakeAccount';

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use(analyticsRouter);
  return app;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockTrackEvent.mockResolvedValue(undefined);
  authState.user = null;
});

describe('POST /api/events help events', () => {
  it('stores a search with the query redacted', async () => {
    const res = await request(makeApp())
      .post('/api/events')
      .send({ event: 'help_search', data: { query: 'Refund me@x.io', results: 0 } });

    expect(res.status).toBe(202);
    expect(mockTrackEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'help_search',
        eventData: { query: 'refund [email]', results: 0 },
      }),
    );
  });

  it('stores a helpful vote', async () => {
    const res = await request(makeApp())
      .post('/api/events')
      .send({ event: 'help_feedback', data: { slug: 'llms-txt-file', helpful: true } });

    expect(res.status).toBe(202);
    expect(mockTrackEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'help_feedback',
        eventData: { slug: 'llms-txt-file', helpful: true },
      }),
    );
  });

  it('stores a search result click', async () => {
    const res = await request(makeApp())
      .post('/api/events')
      .send({
        event: 'help_search_click',
        data: { query: 'robots', slug: 'bot-access-rules', position: 1 },
      });

    expect(res.status).toBe(202);
    expect(mockTrackEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'help_search_click',
        eventData: { query: 'robots', slug: 'bot-access-rules', position: 1 },
      }),
    );
  });

  it('rejects malformed help event data without storing it', async () => {
    const res = await request(makeApp())
      .post('/api/events')
      .send({ event: 'help_feedback', data: { slug: '<script>', helpful: 'yes' } });

    expect(res.status).toBe(400);
    expect(mockTrackEvent).not.toHaveBeenCalled();
  });

  it('gives other events to the catalog of events', async () => {
    const res = await request(makeApp())
      .post('/api/events')
      .send({ event: 'page_view', data: { path: '/pricing', anything: 1 } });

    expect(res.status).toBe(202);
    expect(mockTrackEvent).toHaveBeenCalledWith(
      expect.objectContaining({ eventData: { path: '/pricing' } }),
    );
  });
});

describe('GET /api/admin/analytics/help', () => {
  it('requires an admin', async () => {
    expect((await request(makeApp()).get('/api/admin/analytics/help')).status).toBe(401);

    authState.user = { id: 'u1', role: 'user' };
    expect((await request(makeApp()).get('/api/admin/analytics/help')).status).toBe(403);
    expect(mockGetHelpInsights).not.toHaveBeenCalled();
  });

  it('returns searches and feedback for the requested window', async () => {
    authState.user = { id: 'a1', role: 'admin' };
    mockGetHelpInsights.mockResolvedValue({
      searches: [{ query: 'x402', searches: 3, zeroResults: 3 }],
      feedback: [{ slug: 'llms-txt-file', helpful: 4, notHelpful: 1 }],
    });

    const res = await request(makeApp()).get('/api/admin/analytics/help?days=7');

    expect(res.status).toBe(200);
    expect(mockGetHelpInsights).toHaveBeenCalledWith(7);
    expect(res.body).toEqual({
      days: 7,
      searches: [{ query: 'x402', searches: 3, zeroResults: 3 }],
      feedback: [{ slug: 'llms-txt-file', helpful: 4, notHelpful: 1 }],
    });
  });

  it('clamps the window to a year', async () => {
    authState.user = { id: 'a1', role: 'admin' };
    mockGetHelpInsights.mockResolvedValue({ searches: [], feedback: [] });

    const res = await request(makeApp()).get('/api/admin/analytics/help?days=99999');
    expect(res.body.days).toBe(365);
    expect(mockGetHelpInsights).toHaveBeenCalledWith(365);
  });
});
