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

const ID = '3f2b8c1e-5a47-4d0b-9c36-7e1f0a2b4c5d';
const send = (body: object) => request(makeApp()).post('/api/events').send(body);

// Security audit run-3: the anonymous beacon stored any data object for 12
// months. Now the catalog (shared/analyticsEvents.ts) names each field.
describe('POST /api/events stores only the fields of the catalog', () => {
  it('leaves out a field without a name in the catalog', async () => {
    const data = { reportId: ID, url: 'https://x.test/secret', x: 'a'.repeat(50_000) };
    const res = await send({ event: 'report_viewed', data });

    expect(res.status).toBe(202);
    expect(mockTrackEvent.mock.calls[0][0].eventData).toEqual({ reportId: ID });
  });

  it.each([
    ['signup_gate_shown', { reason: 'anon_daily_cap' }],
    ['pdf_downloaded', { kind: 'page' }],
    ['upgrade_prompt_shown', { feature: 'ai_bots' }],
    ['urgency_panel_shown', { reportId: ID, triggers: 'robots,issues' }],
    ['ai_snapshot_offer_shown', { reportId: ID, state: 'sign_up' }],
    ['ai_bots_refused_shown', { domainId: ID, bot: 'GPTBot' }],
  ])('accepts %s', async (event, data) => {
    const res = await send({ event, data });

    expect(res.status).toBe(202);
    expect(mockTrackEvent).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: event, eventData: data }),
    );
  });
});

describe('POST /api/events refuses what is not an event of the browser', () => {
  it.each([
    // An old tab still sends these two. The server counts them now.
    ['scan_started', { url: 'https://x.test' }],
    ['pricing_viewed', undefined],
    ['mcp_tool_call', undefined],
    ['ai_bots_upgrade_prompt_seen', undefined],
    ['constructor', undefined],
  ])('answers 400 to %s', async (event, data) => {
    const res = await send({ event, data });

    expect(res.status).toBe(400);
    expect(mockTrackEvent).not.toHaveBeenCalled();
  });
});

describe('POST /api/events invite tokens', () => {
  it('keeps an invite token out of the stored event data', async () => {
    const token = 'Zk3-_aB9'.repeat(5) + 'xyz';
    const res = await request(makeApp())
      .post('/api/events')
      .send({
        event: 'page_view',
        data: { path: `/invite/${token}`, referrer: `https://genready.ai/invite/${token}?a=1` },
      });
    expect(res.status).toBe(202);
    const stored = mockTrackEvent.mock.calls[0][0].eventData;
    expect(stored.path).toBe('/invite/:token');
    expect(stored.referrer).toBe('https://genready.ai/invite/:token');
    expect(JSON.stringify(mockTrackEvent.mock.calls[0][0])).not.toContain(token);
  });
});

describe('POST /api/events path', () => {
  it.each([
    ['/report/3f2b8c1e-5a47-4d0b-9c36-7e1f0a2b4c5d', '/report/:jobId'],
    ['/report/:jobId', '/report/:jobId'],
    ['/a text that somebody wrote', '/:unknown'],
    ['/blog/a-post', '/blog/a-post'],
  ])('stores %s as %s', async (path, stored) => {
    await send({ event: 'page_view', data: { path } });
    expect(mockTrackEvent.mock.calls[0][0].eventData).toEqual({ path: stored });
  });
});

describe('POST /api/events referrer', () => {
  it.each([
    ['http://app.test/reset-password?token=made-up', 'http://app.test/reset-password'],
    ['https://news.example/post?id=1', 'https://news.example/post'],
  ])('stores %s as %s', async (referrer, stored) => {
    await request(makeApp())
      .post('/api/events')
      .set('Host', 'app.test')
      .send({ event: 'page_view', data: { path: '/', referrer } });
    expect(mockTrackEvent.mock.calls[0][0].eventData).toEqual({ path: '/', referrer: stored });
  });

  it('stores no referrer when there is none', async () => {
    await send({ event: 'page_view', data: { path: '/', referrer: null } });
    expect(mockTrackEvent.mock.calls[0][0].eventData).toEqual({ path: '/' });
  });
});
