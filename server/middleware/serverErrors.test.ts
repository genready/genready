import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import express, { Router, type NextFunction, type Request, type Response } from 'express';
import request from 'supertest';

const { recordError } = vi.hoisted(() => ({ recordError: vi.fn() }));
vi.mock('../services/errorTracking', () => ({ recordError }));
vi.mock('./securityMiddleware', () => ({ getClientIp: () => '203.0.113.7' }));

const log = vi.fn();
const realConsoleError = console.error;

const fail = (res: Response, status = 500) => res.status(status).json({ message: 'Failed' });
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function makeApp() {
  const { installErrorNotes, serverErrorMiddleware } = await import('./serverErrors');
  installErrorNotes();
  installErrorNotes();
  const app = express();
  app.use(serverErrorMiddleware);
  const things = Router();
  things.get('/:id', (_req, res) => {
    console.error('x', new Error('boom'));
    fail(res);
  });
  app.use('/api/things', things);
  app.get('/slow/:name', async (req, res) => {
    await wait(req.params.name === 'a' ? 30 : 5);
    console.error('failed:', new Error(`error of ${req.params.name}`));
    await wait(req.params.name === 'a' ? 5 : 30);
    fail(res);
  });
  app.get('/two', (_req, res) => {
    console.error('The cache is away:', new Error('first'));
    console.error('Error:', new Error('the reason'));
    fail(res);
  });
  app.get('/silent', (_req, res) => fail(res));
  // As the payment routes do, to keep the error object out of the log.
  app.get('/text', (_req, res) => {
    console.error('[Polar] Checkout error:', 'no product for kris@x.test', { token: 'tok_123' });
    fail(res);
  });
  app.get('/both', (_req, res) => {
    console.error('x', new Error('the reason'));
    console.error('The alert was not sent');
    fail(res);
  });
  app.get('/status/:status', (req, res) => {
    console.error('x', new Error('boom'));
    fail(res, Number(req.params.status));
  });
  app.get('/ok', (_req, res) => {
    console.error('x', new Error('boom'));
    res.json({});
  });
  app.get('/next/:id', (_req, _res, next) => next(new Error('from next')));
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error('Error:', err);
    fail(res);
  });
  return app;
}
const events = () => recordError.mock.calls.map(([event]) => event);

beforeEach(() => {
  recordError.mockReset().mockResolvedValue(undefined);
  log.mockReset();
  console.error = log;
});
afterEach(() => {
  console.error = realConsoleError;
  vi.resetModules();
});

describe('serverErrorMiddleware', () => {
  it('stores the route, the status and the logged error of a 500, and not the address', async () => {
    await request(await makeApp())
      .get('/api/things/secret-token?key=secret-key')
      .set('User-Agent', 'agent/1');

    expect(events()).toEqual([
      {
        userId: undefined,
        eventType: 'server_error',
        eventData: {
          method: 'GET',
          route: '/api/things/:id',
          status: 500,
          message: 'Error: boom',
          stack: expect.stringMatching(/^at /),
        },
        ipAddress: '203.0.113.7',
        userAgent: 'agent/1',
        signals: { internalBrowser: false, automated: false },
      },
    ]);
    expect(JSON.stringify(events())).not.toMatch(/secret/);
  });

  it('keeps the errors of two requests at the same time apart', async () => {
    const app = await makeApp();
    await Promise.all([request(app).get('/slow/a'), request(app).get('/slow/b')]);
    expect(
      events()
        .map(({ eventData }) => eventData.message)
        .sort(),
    ).toEqual(['Error: error of a', 'Error: error of b']);
  });

  it('takes the last logged error: it is the reason of the answer', async () => {
    await request(await makeApp()).get('/two');
    expect(events()[0].eventData.message).toBe('Error: the reason');
  });

  it('takes the text of the log line when it has no error object', async () => {
    await request(await makeApp()).get('/text');
    expect(events()[0].eventData.message).toBe('[Polar] Checkout error: no product for [email]');
  });

  it('prefers an error object to a text', async () => {
    await request(await makeApp()).get('/both');
    expect(events()[0].eventData.message).toBe('Error: the reason');
  });

  it('has the message HTTP 500 when no error is logged', async () => {
    await request(await makeApp()).get('/silent');
    expect(events()[0].eventData).toEqual({
      method: 'GET',
      route: '/silent',
      status: 500,
      message: 'HTTP 500',
    });
  });

  it('stores an error that a route gives to next()', async () => {
    await request(await makeApp()).get('/next/secret-token');
    expect(events()[0].eventData).toMatchObject({
      route: '/next/:id',
      message: 'Error: from next',
    });
  });

  it.each([
    [500, 1],
    [502, 1],
    // A planned refusal.
    [503, 0],
    [404, 0],
  ])('an answer with status %i gives %i rows', async (status, count) => {
    await request(await makeApp()).get(`/status/${status}`);
    expect(events()).toHaveLength(count);
  });

  it('stores nothing for an answer that works or for an address without a route', async () => {
    const app = await makeApp();
    await request(app).get('/ok');
    await request(app).get('/nothing');
    expect(events()).toHaveLength(0);
  });

  it('says so when a middleware fails before a route', async () => {
    const { serverErrorMiddleware } = await import('./serverErrors');
    const app = express();
    app.use(serverErrorMiddleware);
    app.use((_req, res) => void fail(res));
    await request(app).get('/secret');
    expect(events()[0].eventData.route).toBe('(no route)');
  });

  it('writes each line to the log once, unchanged', async () => {
    await request(await makeApp()).get('/api/things/1');
    expect(log.mock.calls).toEqual([['x', expect.objectContaining({ message: 'boom' })]]);
  });

  it('answers the same when the record fails', async () => {
    recordError.mockImplementation(() => {
      throw new Error('no');
    });
    const res = await request(await makeApp()).get('/api/things/1');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ message: 'Failed' });
  });
});

describe('the place of the middleware', () => {
  // setupAuth has the routes of the sign-in, the sign-up and the password.
  it('is before the first route', () => {
    const source = readFileSync(new URL('../routes.ts', import.meta.url), 'utf8');
    const mount = source.indexOf('app.use(serverErrorMiddleware)');
    expect(mount).toBeGreaterThan(0);
    expect(mount).toBeLessThan(source.indexOf('setupAuth(app)'));
    expect(source.indexOf('installErrorNotes()')).toBeGreaterThan(0);
  });
});

describe('recordProcessError', () => {
  it('stores an exception that no route caught', async () => {
    const { recordProcessError } = await import('./serverErrors');
    recordProcessError(new Error('lost'));
    recordProcessError('only a text');
    expect(events()).toEqual([
      {
        eventType: 'server_error',
        eventData: { kind: 'process', message: 'Error: lost', stack: expect.any(String) },
      },
      { eventType: 'server_error', eventData: { kind: 'process', message: 'only a text' } },
    ]);
  });
});
