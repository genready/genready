import { beforeEach, describe, expect, it, vi } from 'vitest';
import express, { Router } from 'express';
import request from 'supertest';

// Express cuts req.path while a request is inside `app.use('/api/v1', router)`,
// and `app.use('*', ...)` leaves only "/". The log needs the path that the
// visitor asked for.
const h = vi.hoisted(() => ({
  log: vi.fn(async (_event: { requestPath?: string }) => {}),
  logRateLimit: vi.fn(async (_event: { requestPath?: string }) => {}),
  recordViolation: vi.fn(async (..._args: unknown[]) => ({ blocked: false })),
}));
vi.mock('../services/securityLogger', () => ({ securityLogger: h }));
vi.mock('../services/ipBlockService', () => ({ ipBlockService: h }));
vi.mock('../services/alertService', () => ({ alertService: {} }));

import {
  handleRateLimitViolation,
  securityLoggingMiddleware,
} from '../middleware/securityMiddleware';

const v1 = Router();
v1.get('/limit', async (req, res) => {
  await handleRateLimitViolation(req);
  res.status(204).end();
});
v1.use((_req, res) => void res.status(401).json({}));
const auth = Router();
auth.use((_req, res) => void res.status(401).json({}));

const app = express();
app.use(securityLoggingMiddleware);
app.use('/api/v1', v1);
app.use('/api/auth', auth);
// As in server/static.ts.
app.use('*', (_req, res) => void res.status(404).json({}));

/** The paths in the log after this request. */
async function logged(url: string) {
  await request(app).get(url);
  return h.log.mock.calls.map(([event]) => event.requestPath);
}

beforeEach(() => vi.clearAllMocks());

describe('the path in the security log', () => {
  it.each([
    ['/api/v1/reports', '/api/v1/reports'],
    ['/api/unknown?key=secret', '/api/unknown'],
    ['/wp-login.php', '/wp-login.php'],
    // An /api path is never a static file.
    ['/api/v1/reports.json', '/api/v1/reports.json'],
    ['/api/unknown.json', '/api/unknown.json'],
  ])('is the whole path of %s, without the query', async (url, path) => {
    expect(await logged(url)).toEqual([path]);
  });

  it.each(['/api/auth/user', '/missing.png', '/assets/old.js'])(
    'has no row for the normal answer of %s',
    async (url) => {
      expect(await logged(url)).toEqual([]);
    },
  );

  it('is the whole path for a rate limit inside a router', async () => {
    await request(app).get('/api/v1/limit');
    expect(h.logRateLimit.mock.calls[0][0].requestPath).toBe('/api/v1/limit');
    expect(h.recordViolation.mock.calls[0][3]).toMatchObject({ path: '/api/v1/limit' });
  });
});
