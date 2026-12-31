import { beforeEach, describe, expect, it, vi } from 'vitest';
import cookieParser from 'cookie-parser';
import express from 'express';
import request from 'supertest';

const h = vi.hoisted(() => ({ trackEvent: vi.fn(), signedIn: true }));
vi.mock('../services/analyticsService', () => ({ trackEvent: h.trackEvent }));
vi.mock('./securityMiddleware', () => ({ getClientIp: () => '203.0.113.9' }));
vi.mock('../auth', () => ({}));

import { analyticsRequestMiddleware } from './analyticsMiddleware';

const TOKEN = 'Zk3-_aB9'.repeat(5) + 'xyz';

const app = express();
app.use(cookieParser());
// The sign-in check of a route sets the account after the middleware, as in the app.
const account = { actorId: 'u1' };
const signIn = (req: object, _res: unknown, next: () => void) => {
  if (h.signedIn) Object.assign(req, { account });
  next();
};
app.use(analyticsRequestMiddleware as never);
app.use(signIn);
app.post('/api/ee/invites/:token/accept', (_req, res) => res.status(200).json({ role: 'member' }));
app.get('/api/other', (_req, res) => res.json({}));
app.get('/api/limited', (_req, res) => res.status(429).json({}));
const mounted = express.Router();
mounted.get('/reports', (_req, res) => res.json({}));
app.use('/api/v1', mounted);
app.get('/api/bot-lists.json', (_req, res) => res.json({}));

beforeEach(() => {
  h.trackEvent.mockReset().mockResolvedValue(undefined);
  h.signedIn = true;
});

describe('analytics middleware', () => {
  it('stores the path of an invite call without its token', async () => {
    await request(app).post(`/api/ee/invites/${TOKEN}/accept`);
    await vi.waitFor(() => expect(h.trackEvent).toHaveBeenCalledTimes(1));
    const data = h.trackEvent.mock.calls[0][0].eventData;
    expect(data.path).toBe('/api/ee/invites/:token/accept');
    expect(JSON.stringify(h.trackEvent.mock.calls[0][0])).not.toContain(TOKEN);
  });

  it('stores the referer of the invite page without its token', async () => {
    await request(app).get('/api/other').set('Referer', `https://genready.ai/invite/${TOKEN}`);
    await vi.waitFor(() => expect(h.trackEvent).toHaveBeenCalledTimes(1));
    expect(h.trackEvent.mock.calls[0][0].eventData.referer).toBe(
      'https://genready.ai/invite/:token',
    );
  });
});

describe('the request', () => {
  it('is stored with its full path, also when a mounted router answers', async () => {
    await request(app).get('/api/v1/reports');
    await vi.waitFor(() => expect(h.trackEvent).toHaveBeenCalledTimes(1));
    expect(h.trackEvent.mock.calls[0][0].eventData.path).toBe('/api/v1/reports');
  });

  it('passes the internal mark of the browser on', async () => {
    await request(app).get('/api/other').set('Cookie', 'gr_internal=1');
    await vi.waitFor(() => expect(h.trackEvent).toHaveBeenCalledTimes(1));
    expect(h.trackEvent.mock.calls[0][0].signals.internalBrowser).toBe(true);
  });
});

describe('a request without an account', () => {
  beforeEach(() => {
    h.signedIn = false;
  });

  it('is not stored when it works: page_view counts the visit', async () => {
    await request(app).get('/api/other');
    await request(app).get('/api/limited');
    await vi.waitFor(() => expect(h.trackEvent).toHaveBeenCalled());
    expect(h.trackEvent.mock.calls.map(([event]) => event.eventData.path)).toEqual([
      '/api/limited',
    ]);
  });

  it('is stored when it is refused or fails', async () => {
    await request(app).get('/api/limited');
    await vi.waitFor(() => expect(h.trackEvent).toHaveBeenCalledTimes(1));
    expect(h.trackEvent.mock.calls[0][0]).toMatchObject({
      eventType: 'api_request',
      eventData: { statusCode: 429 },
    });
  });
});

describe('a public file', () => {
  it('is no API request: nothing is stored, and so no address of the caller', async () => {
    await request(app).get('/api/bot-lists.json');
    await request(app).get('/api/other');
    await vi.waitFor(() => expect(h.trackEvent).toHaveBeenCalledTimes(1));
    expect(h.trackEvent.mock.calls[0][0].eventData.path).toBe('/api/other');
  });
});

describe('the stored referer', () => {
  it.each([
    [`http://app.test/reset-password?token=${TOKEN}`, 'http://app.test/reset-password'],
    [`http://app.test/new/${TOKEN}`, 'http://app.test/:unknown'],
    ['http://app.test/pricing?utm_source=mail', 'http://app.test/pricing?utm_source=mail'],
    [`https://other.test/page?token=${TOKEN}`, 'https://other.test/page'],
    ['', undefined],
  ])('of %s is %s', async (referer, stored) => {
    await request(app).get('/api/other').set('Host', 'app.test').set('Referer', referer);
    await vi.waitFor(() => expect(h.trackEvent).toHaveBeenCalledTimes(1));
    expect(h.trackEvent.mock.calls[0][0].eventData.referer).toBe(stored);
  });
});
