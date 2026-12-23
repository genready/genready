import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHmac } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { withOwnerAccount } from '../../tests/helpers/fakeAccount';

/**
 * The client report routes: the order of the guards, the print token cookie,
 * the print data route and the behavior around the request timeout. The
 * database reads and the render are mocks. The guards, the gate and the token
 * are real.
 */
const h = vi.hoisted(() => ({
  clientNameOf: vi.fn(),
  clientReportVersion: vi.fn(),
  buildClientReportData: vi.fn(),
  renderPdf: vi.fn(),
  readRenderCache: vi.fn(),
  limiter: vi.fn(),
}));

vi.mock('../../db', () => ({ db: {}, pool: {} }));
vi.mock('../../storage', () => ({ storage: {} }));
vi.mock('../../auth', () => ({
  deriveSubKey: (label: string) => createHmac('sha256', 'test-secret').update(label).digest(),
  authenticateToken: (req: any, res: any, next: any) => {
    if (!req.headers['x-test-user']) return res.status(401).json({ message: 'No token' });
    withOwnerAccount(req, { id: 'owner-1', plan: 'agency10', role: 'user', name: 'Olive' });
    next();
  },
}));
vi.mock('../../middleware/pdfRateLimit', () => ({
  pdfExportLimiter: (_req: any, _res: any, next: any) => {
    h.limiter();
    next();
  },
}));
vi.mock('../../services/pdfRender', () => ({
  renderPdf: h.renderPdf,
  readRenderCache: h.readRenderCache,
}));
vi.mock('../clientReport', async () => ({
  ...(await vi.importActual<object>('../clientReport')),
  clientNameOf: h.clientNameOf,
  clientReportVersion: h.clientReportVersion,
  buildClientReportData: h.buildClientReportData,
}));

import {
  clientReportRouter,
  PRINT_TOKEN_COOKIE,
  PRINT_TOKEN_PATH,
  reportBuildGate,
  requestIsGone,
} from './clientReport';
import { signPrintToken } from '../printToken';

const CLIENT_ID = '11111111-1111-4111-8111-111111111111';
const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const logged = () => JSON.stringify((console.error as any).mock.calls);

function makeApp(beforeRoutes?: express.RequestHandler) {
  const app = express();
  app.use(cookieParser());
  if (beforeRoutes) app.use(beforeRoutes);
  app.use(clientReportRouter);
  return app;
}

/** A middleware that answers 408 after 10 ms, as the request timeout does. */
const timeout408: express.RequestHandler = (_req, res, next) => {
  setTimeout(() => {
    if (!res.headersSent) res.status(408).json({ code: 'REQUEST_TIMEOUT' });
  }, 10);
  next();
};

beforeEach(() => {
  for (const mock of Object.values(h)) mock.mockReset();
  h.clientNameOf.mockResolvedValue('Acme');
  h.clientReportVersion.mockResolvedValue('abc123abc123');
  h.renderPdf.mockResolvedValue({ pdf: Buffer.from('%PDF-1.7 test'), cached: false });
  h.readRenderCache.mockResolvedValue(null);
  h.buildClientReportData.mockResolvedValue({ clientName: 'Acme', sites: [] });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => vi.restoreAllMocks());

describe('GET /api/ee/clients/:clientId/report.pdf', () => {
  const get = (id: string) =>
    request(makeApp()).get(`/api/ee/clients/${id}/report.pdf`).set('x-test-user', 'owner-1');

  it('answers 404 for a bad id before the limiter, so it spends no part of the budget', async () => {
    for (const bad of ['nope', '123', 'x'.repeat(40)]) {
      const res = await get(bad);
      expect(res.status, bad).toBe(404);
      expect(res.body.code).toBe('CLIENT_NOT_FOUND');
    }
    expect(h.limiter).not.toHaveBeenCalled();
    expect(h.clientNameOf).not.toHaveBeenCalled();
  });

  it('control: a good id passes through the limiter once and renders', async () => {
    const res = await get(CLIENT_ID);
    expect(res.status).toBe(200);
    expect(h.limiter).toHaveBeenCalledTimes(1);
  });

  it('does not repeat the client name on the right of the header when the header already shows it', async () => {
    // The mock owner has no brand name, so the header label is the client name.
    await get(CLIENT_ID);
    const options = h.renderPdf.mock.calls[0][0];
    expect(options.branding.headerLabel).toBe('ACME');
    expect(options.documentDomain).toBe('');
  });

  it('puts the print token in a cookie for the print data route only, and never in the URL', async () => {
    await get(CLIENT_ID);
    const options = h.renderPdf.mock.calls[0][0];
    const [cookie] = options.extraCookies;
    expect(cookie.name).toBe(PRINT_TOKEN_COOKIE);
    expect(cookie.path).toBe('/api/ee/print/client-report/');
    expect(PRINT_TOKEN_PATH).toBe('/api/ee/print/client-report/');
    // The data route of the client is under that path, and no other route of the app is.
    expect(`/api/ee/print/client-report/${CLIENT_ID}`.startsWith(cookie.path)).toBe(true);
    expect('/api/auth/user'.startsWith(cookie.path)).toBe(false);
    expect(options.printPath).not.toContain(cookie.value);
  });

  describe('after the request timeout answered 408 (the render runs on)', () => {
    const late = (request_: ReturnType<typeof get>) => request_;

    it('a render that succeeds late logs no failure and sends no second answer', async () => {
      h.renderPdf.mockImplementation(async () => {
        await later(80);
        return { pdf: Buffer.from('%PDF-1.7 test'), cached: false };
      });
      const res = await late(
        request(makeApp(timeout408))
          .get(`/api/ee/clients/${CLIENT_ID}/report.pdf`)
          .set('x-test-user', 'owner-1'),
      );
      expect(res.status).toBe(408);
      await later(150);
      expect(logged()).not.toContain('failed');
    });

    it('a render that waited for its turn past the timeout does not start and logs nothing', async () => {
      let release!: () => void;
      const hold = new Promise<void>((resolve) => (release = resolve));
      h.renderPdf.mockImplementation(async () => {
        await hold;
        return { pdf: Buffer.from('%PDF-1.7 test'), cached: false };
      });
      const app = makeApp(timeout408);
      const OTHER = '33333333-3333-4333-8333-333333333333';
      // The first render of the owner holds the slot; the second request waits and gets 408.
      const first = request(app)
        .get(`/api/ee/clients/${CLIENT_ID}/report.pdf`)
        .set('x-test-user', 'owner-1');
      const firstDone = first.then((r) => r);
      await later(5);
      const second = await request(app)
        .get(`/api/ee/clients/${OTHER}/report.pdf`)
        .set('x-test-user', 'owner-1');
      expect(second.status).toBe(408);
      release();
      await firstDone;
      await later(50);
      expect(h.renderPdf).toHaveBeenCalledTimes(1);
      expect(logged()).not.toContain('failed');
    });

    it('a render that fails late writes no second answer and throws nothing', async () => {
      h.renderPdf.mockImplementation(async () => {
        await later(80);
        throw new Error('late failure');
      });
      const res = await request(makeApp(timeout408))
        .get(`/api/ee/clients/${CLIENT_ID}/report.pdf`)
        .set('x-test-user', 'owner-1');
      expect(res.status).toBe(408);
      await later(150);
      expect(logged()).toContain('render failed');
      expect(logged()).not.toContain('client report failed');
    });
  });
});

describe('report builds at the same time', () => {
  const OTHER_CLIENT = '22222222-2222-4222-8222-222222222222';
  const pdf = (id: string) =>
    request(makeApp()).get(`/api/ee/clients/${id}/report.pdf`).set('x-test-user', 'owner-1');

  /** renderPdf waits until `release`; `started` counts the renders that began. */
  function holdRenders() {
    let release!: () => void;
    const hold = new Promise<void>((resolve) => (release = resolve));
    const started: string[] = [];
    h.renderPdf.mockImplementation(async (options: { printPath: string }) => {
      started.push(options.printPath);
      await hold;
      return { pdf: Buffer.from('%PDF-1.7 test'), cached: false };
    });
    return { release, started };
  }

  it('a cached report answers at once while a render of the same owner runs', async () => {
    const renders = holdRenders();
    h.readRenderCache.mockImplementation(async (options: { printPath: string }) =>
      options.printPath.includes(OTHER_CLIENT) ? Buffer.from('%PDF-1.7 cached') : null,
    );
    const first = pdf(CLIENT_ID).then((r) => r);
    await later(20);
    const cached = await pdf(OTHER_CLIENT);
    expect(cached.status).toBe(200);
    expect(cached.headers['x-pdf-cache']).toBe('hit');
    expect(renders.started).toHaveLength(1);
    renders.release();
    expect((await first).status).toBe(200);
  });

  it('one owner renders one report at a time, so a burst of one agency cannot hold both build slots', async () => {
    const renders = holdRenders();
    const both = Promise.all([pdf(CLIENT_ID).then((r) => r), pdf(OTHER_CLIENT).then((r) => r)]);
    await later(50);
    expect(renders.started).toHaveLength(1);
    renders.release();
    const answers = await both;
    expect(answers.map((r) => r.status)).toEqual([200, 200]);
    expect(renders.started).toHaveLength(2);
  });
});

describe('GET /api/ee/print/client-report/:clientId', () => {
  let server: http.Server | undefined;
  afterEach(async () => {
    await new Promise((resolve) => (server ? server.close(resolve) : resolve(undefined)));
    server = undefined;
  });

  const token = () => signPrintToken({ ownerId: 'owner-1', clientId: CLIENT_ID }, new Date());

  /** A request on a real socket, so the test can close it. */
  async function open(): Promise<http.ClientRequest> {
    server = http.createServer(makeApp());
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const req = http.get({
      host: '127.0.0.1',
      port,
      path: `/api/ee/print/client-report/${CLIENT_ID}`,
      headers: { cookie: `${PRINT_TOKEN_COOKIE}=${token()}` },
    });
    req.on('error', () => {});
    return req;
  }

  /** Fill both slots of the gate, until `release` is called. */
  function fillGate() {
    let release!: () => void;
    const hold = new Promise<void>((resolve) => (release = resolve));
    const slots = [reportBuildGate.run(() => hold), reportBuildGate.run(() => hold)];
    return { release, done: Promise.all(slots) };
  }

  it('a queued build is skipped when the connection closed while it waited', async () => {
    const gate = fillGate();
    const req = await open();
    await later(100); // The request is in the queue.
    req.destroy();
    await later(100); // The server saw the close.
    gate.release();
    await gate.done;
    await later(50);
    expect(h.buildClientReportData).not.toHaveBeenCalled();
  });

  it('builds the data at the time the PDF request signed the token, not at its own time', async () => {
    const signed = new Date(Date.now() - 30_000);
    const res = await request(makeApp())
      .get(`/api/ee/print/client-report/${CLIENT_ID}`)
      .set(
        'Cookie',
        `${PRINT_TOKEN_COOKIE}=${signPrintToken({ ownerId: 'owner-1', clientId: CLIENT_ID }, signed)}`,
      );
    expect(res.status).toBe(200);
    expect(h.buildClientReportData).toHaveBeenCalledWith('owner-1', CLIENT_ID, signed);
  });

  it('control: a queued build runs when the connection stays open', async () => {
    const gate = fillGate();
    const req = await open();
    await later(100);
    gate.release();
    await gate.done;
    const status = await new Promise<number | undefined>((resolve) =>
      req.on('response', (res) => {
        res.resume();
        resolve(res.statusCode);
      }),
    );
    expect(status).toBe(200);
    expect(h.buildClientReportData).toHaveBeenCalledTimes(1);
  });
});

describe('requestIsGone', () => {
  const live = () => ({
    req: { socket: { destroyed: false }, destroyed: true } as any,
    res: { headersSent: false, writableEnded: false, destroyed: false, closed: false } as any,
  });

  it('is false for a live request, also when req.destroyed is true (a read body)', () => {
    const { req, res } = live();
    expect(requestIsGone(req, res)).toBe(false);
  });

  it.each([
    ['the answer was sent', { headersSent: true }],
    ['the answer ended', { writableEnded: true }],
    ['the response is destroyed', { destroyed: true }],
    ['the response is closed', { closed: true }],
  ])('is true when %s', (_label, over) => {
    const { req, res } = live();
    expect(requestIsGone(req, { ...res, ...over })).toBe(true);
  });

  it('is true when the socket is destroyed', () => {
    const { res } = live();
    expect(requestIsGone({ socket: { destroyed: true } } as any, res)).toBe(true);
  });
});
