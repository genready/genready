import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

// The beacon sends the campaign tags of the page address in the request body
// (client/src/lib/analytics.ts). Before this, the route read them only from
// the query string of /api/events itself, which never has any, so every visit
// was recorded without a source.

const { mockTrackEvent } = vi.hoisted(() => ({ mockTrackEvent: vi.fn() }));

vi.mock('../db', () => ({ db: {}, pool: {} }));

vi.mock('../services/analyticsService', () => ({
  trackEvent: mockTrackEvent,
  getHelpInsights: vi.fn(),
  getClientErrorInsights: vi.fn(),
}));

vi.mock('../middleware/securityMiddleware', () => ({
  getClientIp: () => '203.0.113.7',
  handleRateLimitViolation: vi.fn(),
}));

vi.mock('../auth', () => ({
  optionalAuthenticateToken: (_req: any, _res: any, next: any) => next(),
  authenticateToken: (_req: any, res: any) => res.status(401).end(),
  requireAdmin: (_req: any, res: any) => res.status(403).end(),
}));

import analyticsRouter from '../routes/analytics';

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use(analyticsRouter);
  return app;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockTrackEvent.mockResolvedValue(undefined);
});

describe('POST /api/events from an automated browser', () => {
  it('passes the signal on and does not store it in the data', async () => {
    await request(makeApp())
      .post('/api/events')
      .send({ event: 'page_view', data: { path: '/' }, automated: true });
    const call = mockTrackEvent.mock.calls[0][0];
    expect(call.signals.automated).toBe(true);
    expect(call.eventData).toEqual({ path: '/' });
  });
});

describe('POST /api/events campaign tags', () => {
  it('stores the utm tags sent in the body', async () => {
    const res = await request(makeApp())
      .post('/api/events')
      .send({
        event: 'page_view',
        data: { path: '/' },
        utm: { utm_source: 'reddit', utm_medium: 'comment', utm_campaign: 'audit-thread' },
      });

    expect(res.status).toBe(202);
    expect(mockTrackEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'page_view',
        eventData: {
          path: '/',
          utm: { utm_source: 'reddit', utm_medium: 'comment', utm_campaign: 'audit-thread' },
        },
      }),
    );
  });

  it('drops unknown tags and oversized values', async () => {
    await request(makeApp())
      .post('/api/events')
      .send({
        event: 'page_view',
        utm: { utm_source: 'x'.repeat(500), utm_medium: 'email', gclid: 'abc' },
      });

    expect(mockTrackEvent.mock.calls[0][0].eventData).toEqual({ utm: { utm_medium: 'email' } });
  });

  it('stores no utm field when none is sent', async () => {
    await request(makeApp())
      .post('/api/events')
      .send({ event: 'page_view', data: { path: '/' } });

    expect(mockTrackEvent.mock.calls[0][0].eventData).toEqual({ path: '/' });
  });
});

// Security audit run-3: the anonymous beacon stored any data object up to the
// 100 KB body limit for 12 months. Data above 2 KB is now dropped.
describe('POST /api/events data size', () => {
  it('drops a data object above 2 KB but keeps the event', async () => {
    const res = await request(makeApp())
      .post('/api/events')
      .send({ event: 'page_view', data: { x: 'a'.repeat(95_000) } });

    expect(res.status).toBe(202);
    expect(mockTrackEvent.mock.calls[0][0].eventData).toEqual({});
  });

  it('keeps a normal data object', async () => {
    const url = `https://example.com/${'p'.repeat(1500)}`;
    await request(makeApp())
      .post('/api/events')
      .send({ event: 'scan_started', data: { url, domain: 'example.com' } });

    expect(mockTrackEvent.mock.calls[0][0].eventData).toEqual({ url, domain: 'example.com' });
  });
});

// The upgrade cards and the AI bot section fire these events. Without them in the allow list the
// beacon got a 400 and nothing was counted.
describe('POST /api/events upgrade prompt and AI bot events', () => {
  it.each([
    'search_console_upgrade_prompt_seen',
    'ai_visibility_upgrade_prompt_seen',
    'ai_snapshot_offer_shown',
    'ai_bots_upgrade_prompt_seen',
    'ai_bots_refused_shown',
    'ai_bots_block_marked_intentional',
  ])('accepts %s', async (event) => {
    const res = await request(makeApp()).post('/api/events').send({ event });

    expect(res.status).toBe(202);
    expect(mockTrackEvent).toHaveBeenCalledWith(expect.objectContaining({ eventType: event }));
  });
});

describe('POST /api/events urgency panel events', () => {
  it.each(['urgency_panel_shown', 'urgency_panel_clicked'])('accepts %s', async (event) => {
    const res = await request(makeApp())
      .post('/api/events')
      .send({ event, data: { reportId: 'abc', triggers: 'robots,issues' } });

    expect(res.status).toBe(202);
    expect(mockTrackEvent).toHaveBeenCalledWith(expect.objectContaining({ eventType: event }));
  });
});

describe('POST /api/events invite tokens', () => {
  it('keeps an invite token out of the stored event data', async () => {
    const token = 'Zk3-_aB9'.repeat(5) + 'xyz';
    const res = await request(makeApp())
      .post('/api/events')
      .send({
        event: 'page_view',
        data: { path: `/invite/${token}`, url: `https://genready.ai/invite/${token}?a=1` },
      });
    expect(res.status).toBe(202);
    const stored = mockTrackEvent.mock.calls[0][0].eventData;
    expect(stored.path).toBe('/invite/:token');
    expect(stored.url).toBe('https://genready.ai/invite/:token?a=1');
    expect(JSON.stringify(mockTrackEvent.mock.calls[0][0])).not.toContain(token);
  });
});

describe('POST /api/events referrer', () => {
  it.each([
    ['http://app.test/reset-password?token=made-up', 'http://app.test/reset-password'],
    ['https://news.example/post?id=1', 'https://news.example/post'],
    [null, null],
  ])('stores %s as %s', async (referrer, stored) => {
    await request(makeApp())
      .post('/api/events')
      .set('Host', 'app.test')
      .send({ event: 'page_view', data: { path: '/', referrer } });
    expect(mockTrackEvent.mock.calls[0][0].eventData).toEqual({ path: '/', referrer: stored });
  });
});
