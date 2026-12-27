import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express from 'express';
import cookieParser from 'cookie-parser';
import compression from 'compression';
import helmet from 'helmet';
import request from 'supertest';
import { resetIpLists } from '../services/aiBots/ipLists';
import { csrfMiddleware } from '../middleware/csrf';
import { createSessionCookie } from '../middleware/sessionCookie';
import botListsRouter from './botLists';

vi.mock('../utils/logger', () => {
  const log = { warn: vi.fn(), info: vi.fn(), error: vi.fn() };
  return { createLogger: () => log, logger: log };
});

beforeEach(() => {
  resetIpLists();
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')));
});
afterEach(() => vi.unstubAllGlobals());

describe('GET /api/bot-lists.json', () => {
  const app = express();
  app.use(botListsRouter);

  it('is public JSON that a cache keeps for a day', async () => {
    const res = await request(app).get('/api/bot-lists.json');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.headers['cache-control']).toBe('public, max-age=86400');
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(res.body.format).toBe(1);
    expect(res.body.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(res.body.cloudflare).toContain('173.245.48.0/20');
  });

  it('answers a HEAD request and takes no parameter', async () => {
    expect((await request(app).head('/api/bot-lists.json')).status).toBe(200);
    const res = await request(app).get('/api/bot-lists.json?site=example.com');
    expect(res.body.format).toBe(1);
  });
});

describe('GET /api/bot-lists.json behind the middleware of the app', () => {
  // The same order as server/index.ts: headers, compression, cookies, session, CSRF.
  const app = express();
  app.use(helmet());
  app.use(compression());
  app.use(cookieParser());
  app.use(createSessionCookie());
  app.use(csrfMiddleware);
  app.get('/api/other', (_req, res) => res.json({ ok: true }));
  app.use(botListsRouter);

  it('sends no cookie and the exact cache header', async () => {
    const res = await request(app).get('/api/bot-lists.json').set('Accept-Encoding', 'gzip');
    expect(res.status).toBe(200);
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(res.headers['cache-control']).toBe('public, max-age=86400');
    expect(res.headers['content-encoding']).toBe('gzip');
    expect(res.body.format).toBe(1);
  });

  it('control: another API path still gets the session cookie', async () => {
    const res = await request(app).get('/api/other');
    expect(String(res.headers['set-cookie'])).toContain('sessionId=');
  });
});
