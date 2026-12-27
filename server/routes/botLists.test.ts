import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express from 'express';
import cookieParser from 'cookie-parser';
import compression from 'compression';
import helmet from 'helmet';
import request from 'supertest';
import { resetIpLists } from '../services/aiBots/ipLists';
import { csrfMiddleware } from '../middleware/csrf';
import { createSessionCookie } from '../middleware/sessionCookie';
import { CSRF_ERROR_CODE } from '@shared/csrf';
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

// The same order as server/index.ts: headers, compression, cookies, session, CSRF.
function makeApp(
  session: ReturnType<typeof createSessionCookie> = createSessionCookie(),
  csrf: typeof csrfMiddleware = csrfMiddleware,
  router: typeof botListsRouter = botListsRouter,
) {
  const app = express();
  app.use(helmet());
  app.use(compression());
  app.use(cookieParser());
  app.use(session);
  app.use(csrf);
  app.get('/api/other', (_req, res) => res.json({ ok: true }));
  app.use(router);
  app.use(
    (
      err: { status?: number; message?: string },
      _req: unknown,
      res: express.Response,
      _next: unknown,
    ) => {
      res.status(err.status ?? 500).json({ message: err.message });
    },
  );
  return app;
}

describe('GET /api/bot-lists.json behind the middleware of the app', () => {
  const app = makeApp();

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

describe('other spellings of the address', () => {
  // The session cookie skips the exact path only. A spelling that the router
  // accepted would get a cookie and a public cache header together.
  const variants = ['/api/bot-lists.json/', '/API/bot-lists.json', '/api/Bot-Lists.json'];

  it.each(variants)('%s is not the file', async (path) => {
    for (const app of [express().use(botListsRouter), makeApp()]) {
      const res = await request(app).get(path);
      expect(res.status, path).toBe(404);
      expect(res.headers['cache-control'] ?? '', path).not.toContain('public');
    }
  });

  it('stays exact when the app is mounted with the default options of Express', async () => {
    const app = express();
    app.set('case sensitive routing', false);
    app.set('strict routing', false);
    app.use('/', botListsRouter);
    expect((await request(app).get('/Api/bot-lists.json')).status).toBe(404);
    expect((await request(app).get('/api/bot-lists.json/')).status).toBe(404);
    expect((await request(app).get('/api/bot-lists.json')).status).toBe(200);
  });
});

describe('CSRF on the public file', () => {
  it('lets GET and HEAD pass with no cookie, and refuses POST like any other path', async () => {
    const app = makeApp();
    for (const method of ['get', 'head'] as const) {
      const res = await request(app)[method]('/api/bot-lists.json');
      expect(res.status, method).toBe(200);
      expect(res.headers['set-cookie'], method).toBeUndefined();
    }
    const post = await request(app).post('/api/bot-lists.json').send({});
    expect(post.status).toBe(403);
    expect(post.body.code).toBe(CSRF_ERROR_CODE);
    const other = await request(app).post('/api/other').send({});
    expect(other.status).toBe(403);
  });

  describe('in production mode', () => {
    afterEach(() => {
      vi.unstubAllEnvs();
      vi.resetModules();
    });

    it('gives the same answers', async () => {
      vi.stubEnv('NODE_ENV', 'production');
      vi.stubEnv('JWT_SECRET', 'j'.repeat(40));
      vi.stubEnv('CSRF_SECRET', 'c'.repeat(40));
      vi.stubEnv('SESSION_SECRET', 's'.repeat(40));
      vi.resetModules();
      const csrf = await import('../middleware/csrf');
      const session = await import('../middleware/sessionCookie');
      const router = await import('./botLists');
      const app = makeApp(session.createSessionCookie(), csrf.csrfMiddleware, router.default);
      for (const method of ['get', 'head'] as const) {
        const res = await request(app)[method]('/api/bot-lists.json');
        expect(res.status, method).toBe(200);
        expect(res.headers['set-cookie'], method).toBeUndefined();
      }
      expect((await request(app).post('/api/bot-lists.json').send({})).status).toBe(403);
      expect((await request(app).post('/api/other').send({})).status).toBe(403);
    });
  });
});
