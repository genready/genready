import { randomUUID } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  readOffer: vi.fn(),
  startOffer: vi.fn(),
  trackEventOnce: vi.fn(),
}));
vi.mock('../services/aiTracking/snapshotOffer', () => ({
  readOffer: h.readOffer,
  startOffer: h.startOffer,
}));
vi.mock('../services/analyticsService', () => ({ trackEventOnce: h.trackEventOnce }));
vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../auth', async () => {
  const { withOwnerAccount } = await import('../tests/helpers/fakeAccount');
  const signIn = (req: any) => {
    const id = req.headers['x-test-user'];
    if (id) withOwnerAccount(req, { id, plan: 'free', role: 'user' });
    return Boolean(id);
  };
  return {
    optionalAuthenticateToken: (req: any, _res: any, next: any) => {
      signIn(req);
      next();
    },
    authenticateToken: (req: any, res: any, next: any) =>
      signIn(req) ? next() : res.status(401).json({ message: 'No authentication token provided' }),
  };
});

import router from './aiSnapshotOffer';

const REPORT = '44444444-4444-4444-8444-444444444444';
const offer = (state: string) => ({
  state,
  hostname: 'example.com',
  site: { id: 'd1', hostname: 'example.com' },
  view: null,
});
const app = express();
app.use(express.json());
app.use(router);
let user: string;
const path = (id = REPORT) => `/api/report/${id}/ai-snapshot`;
const get = (id?: string) => request(app).get(path(id)).set('x-test-user', user);
const post = (id?: string) => request(app).post(path(id)).set('x-test-user', user);

beforeEach(() => {
  vi.stubEnv('CLORO_API_KEY', randomUUID());
  vi.stubEnv('AI_TRACKING_ENABLED', '1');
  user = randomUUID();
  for (const mock of Object.values(h)) mock.mockReset();
  h.trackEventOnce.mockResolvedValue(undefined);
  h.readOffer.mockResolvedValue(offer('available'));
  h.startOffer.mockResolvedValue({ started: true, offer: offer('queued') });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('GET /api/report/:jobId/ai-snapshot', () => {
  it('answers a visitor and a signed-in reader', async () => {
    expect((await request(app).get(path())).body.data.state).toBe('available');
    expect(h.readOffer).toHaveBeenLastCalledWith(null, REPORT);
    expect((await get()).status).toBe(200);
    expect(h.readOffer).toHaveBeenLastCalledWith(
      { ownerId: user, plan: 'free', role: 'user', trialEndsAt: null },
      REPORT,
    );
  });

  it('a result that is done counts as seen, once for each person', async () => {
    h.readOffer.mockResolvedValue(offer('done'));
    await get();
    expect(h.trackEventOnce).toHaveBeenCalledWith({
      userId: user,
      eventType: 'ai_snapshot_seen',
      eventData: { domainId: 'd1' },
    });
  });

  it('refuses a wrong id, an unknown report and a failed read', async () => {
    expect((await get('nope')).status).toBe(400);
    h.readOffer.mockResolvedValue(null);
    expect((await get()).status).toBe(404);
    h.readOffer.mockRejectedValue(new Error('down'));
    expect((await get()).status).toBe(503);
  });
});

describe('POST /api/report/:jobId/ai-snapshot', () => {
  it('needs an account', async () => {
    expect((await request(app).post(path())).status).toBe(401);
    expect(h.startOffer).not.toHaveBeenCalled();
  });

  it('does not exist while tracking is off', async () => {
    vi.stubEnv('AI_TRACKING_ENABLED', '0');
    expect((await post()).status).toBe(404);
    expect(h.startOffer).not.toHaveBeenCalled();
  });

  it('starts, answers the new state and counts the start', async () => {
    const res = await post();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, data: offer('queued') });
    expect(h.trackEventOnce).toHaveBeenCalledWith({
      userId: user,
      eventType: 'ai_snapshot_started',
      eventData: { domainId: 'd1' },
    });
  });

  it('counts nothing when nothing started', async () => {
    h.startOffer.mockResolvedValue({ started: false, offer: offer('other_site') });
    expect((await post()).body.data.state).toBe('other_site');
    expect(h.trackEventOnce).not.toHaveBeenCalled();
  });

  it('refuses a wrong id, an unknown report and a failed start', async () => {
    expect((await post('nope')).status).toBe(400);
    h.startOffer.mockResolvedValue(null);
    expect((await post()).status).toBe(404);
    h.startOffer.mockRejectedValue(new Error('down'));
    expect((await post()).status).toBe(503);
  });

  it('allows 5 starts an hour', async () => {
    for (let i = 0; i < 5; i += 1) expect((await post()).status).toBe(200);
    expect((await post()).status).toBe(429);
  });
});
