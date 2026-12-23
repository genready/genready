import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { readFileSync } from 'node:fs';
import { withMemberAccount, withOwnerAccount } from '../../tests/helpers/fakeAccount';

/**
 * Clients and the client report on the versioned API (phase 3e, Task 15).
 * The credential check is stubbed. requireScope, the binding, the plan check
 * and sendClientReport stay real. The database reads and the render are mocks.
 */
const h = vi.hoisted(() => ({
  listClients: vi.fn(),
  clientNameOf: vi.fn(),
  clientReportVersion: vi.fn(),
  renderPdf: vi.fn(),
  readRenderCache: vi.fn(),
  getDomain: vi.fn(),
}));

vi.mock('../../db', () => ({
  db: { select: vi.fn(), execute: vi.fn() },
  pool: { query: vi.fn() },
}));
vi.mock('../../storage', () => ({ storage: { getUser: vi.fn() } }));
vi.mock('../../services/domainService', async () => {
  const actual = await vi.importActual<object>('../../services/domainService');
  return { ...actual, getDomain: h.getDomain };
});
vi.mock('../clients', async () => ({
  ...(await vi.importActual<object>('../clients')),
  listClients: h.listClients,
}));
vi.mock('../clientReport', async () => ({
  ...(await vi.importActual<object>('../clientReport')),
  clientNameOf: h.clientNameOf,
  clientReportVersion: h.clientReportVersion,
}));
vi.mock('../../services/pdfRender', () => ({
  renderPdf: h.renderPdf,
  readRenderCache: h.readRenderCache,
}));

let scopes: string[] = [];
let boundDomainId: string | null = null;
let ownerPlan = 'agency10';
let asMember = false;
let asClient = false;
vi.mock('../../middleware/apiKeyAuth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../middleware/apiKeyAuth')>();
  return {
    ...actual,
    apiKeyAuth: (req: any, _res: any, next: any) => {
      if (asMember) {
        withMemberAccount(
          req,
          { id: 'member-1', role: 'user', plan: 'free' },
          { id: 'owner-1', role: 'user', plan: ownerPlan },
        );
      } else {
        withOwnerAccount(req, { id: 'owner-1', role: 'user', plan: ownerPlan });
      }
      if (asClient) req.account.role = 'client';
      req.apiKey = {
        id: 'key-1',
        userId: 'owner-1',
        scopes,
        domainId: boundDomainId,
        kind: 'api_key',
      };
      next();
    },
  };
});

import router from './apiV1Clients';

const CLIENT_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ID = '22222222-2222-4222-8222-222222222222';
const DOMAIN_ID = '33333333-3333-4333-8333-333333333333';
const READ = ['domain:read'];

const row = (over: Record<string, unknown> = {}) => ({
  id: CLIENT_ID,
  name: 'Acme',
  createdAt: new Date('2026-12-01T10:00:00.000Z'),
  domainIds: [DOMAIN_ID],
  users: [{ userId: 'u1', name: 'Pat', email: 'pat@acme.test', suspended: false }],
  invites: [{ id: 'i1', email: 'new@acme.test', expiresAt: new Date(), expired: false }],
  ...over,
});

async function makeApp() {
  const { apiKeyAuth } = await import('../../middleware/apiKeyAuth');
  const server = express();
  server.use(express.json());
  server.use('/api/v1', apiKeyAuth as never, router);
  return server;
}

beforeEach(() => {
  for (const mock of Object.values(h)) mock.mockReset();
  scopes = READ;
  boundDomainId = null;
  ownerPlan = 'agency10';
  asMember = false;
  asClient = false;
  h.listClients.mockResolvedValue([row()]);
  h.clientNameOf.mockResolvedValue('Acme');
  h.clientReportVersion.mockResolvedValue('v1');
  h.renderPdf.mockResolvedValue({ pdf: Buffer.from('%PDF-1.7 test'), cached: false });
  h.readRenderCache.mockResolvedValue(null);
  h.getDomain.mockResolvedValue({
    id: DOMAIN_ID,
    userId: 'owner-1',
    archivedAt: null,
    hostname: 'acme.test',
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => vi.restoreAllMocks());

describe('GET /api/v1/clients', () => {
  it('lists the clients of the owner for a member key, with no logins or invites', async () => {
    asMember = true;
    const res = await request(await makeApp()).get('/api/v1/clients');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      clients: [
        {
          id: CLIENT_ID,
          name: 'Acme',
          domainIds: [DOMAIN_ID],
          createdAt: '2026-12-01T10:00:00.000Z',
        },
      ],
    });
    expect(h.listClients).toHaveBeenCalledWith('owner-1');
    expect(JSON.stringify(res.body)).not.toContain('acme.test');
  });

  it('answers an empty list for an Agency owner without clients', async () => {
    h.listClients.mockResolvedValue([]);
    const res = await request(await makeApp()).get('/api/v1/clients');
    expect(res.status).toBe(200);
    expect(res.body.data.clients).toEqual([]);
  });

  it('answers 404 to a key bound to one site, and reads nothing', async () => {
    boundDomainId = DOMAIN_ID;
    const res = await request(await makeApp()).get('/api/v1/clients');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(h.listClients).not.toHaveBeenCalled();
  });

  it('answers 403 PLAN_REQUIRED to an owner on a plan that is not Agency', async () => {
    ownerPlan = 'pro3';
    const res = await request(await makeApp()).get('/api/v1/clients');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('PLAN_REQUIRED');
    expect(h.listClients).not.toHaveBeenCalled();
  });

  it('answers 403 to a key without domain:read', async () => {
    scopes = ['report:read'];
    const res = await request(await makeApp()).get('/api/v1/clients');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
    expect(h.listClients).not.toHaveBeenCalled();
  });

  it('answers 403 to a client account that reaches the route', async () => {
    asClient = true;
    const res = await request(await makeApp()).get('/api/v1/clients');
    expect(res.status).toBe(403);
    expect(h.listClients).not.toHaveBeenCalled();
  });

  it('answers 500 with a fixed text when the read fails, and logs the error name only', async () => {
    h.listClients.mockRejectedValue(new Error('secret connection string'));
    const res = await request(await makeApp()).get('/api/v1/clients');
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('secret');
    expect(JSON.stringify((console.error as any).mock.calls)).not.toContain('secret');
  });
});

describe('GET /api/v1/clients/:id/report', () => {
  const url = (id = CLIENT_ID) => `/api/v1/clients/${id}/report`;

  it('answers application/pdf for the client of the owner of a member key', async () => {
    asMember = true;
    const res = await request(await makeApp())
      .get(url())
      .buffer(true)
      .parse((r, cb) => {
        const parts: Buffer[] = [];
        r.on('data', (c: Buffer) => parts.push(c));
        r.on('end', () => cb(null, Buffer.concat(parts)));
      });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="/);
    expect(res.headers['x-pdf-cache']).toBe('miss');
    expect((res.body as Buffer).toString()).toContain('%PDF-1.7');
    // The owner comes from the account, never from the request.
    expect(h.clientNameOf).toHaveBeenCalledWith('owner-1', CLIENT_ID);
    expect(h.renderPdf.mock.calls[0][0].cache.userId).toBe('owner-1');
  });

  it('answers the same 404 for a client of another owner and for a missing client', async () => {
    h.clientNameOf.mockResolvedValue(null);
    const a = await request(await makeApp()).get(url(CLIENT_ID));
    const b = await request(await makeApp()).get(url(OTHER_ID));
    expect(a.status).toBe(404);
    expect(b.status).toBe(404);
    expect(a.body.error).toEqual(b.body.error);
    expect(a.body.error.code).toBe('NOT_FOUND');
    expect(h.renderPdf).not.toHaveBeenCalled();
  });

  it('answers 404 to a key bound to one site, and reads nothing', async () => {
    boundDomainId = DOMAIN_ID;
    const res = await request(await makeApp()).get(url());
    expect(res.status).toBe(404);
    expect(h.clientNameOf).not.toHaveBeenCalled();
  });

  it('answers 403 PLAN_REQUIRED to an owner on a plan that is not Agency', async () => {
    ownerPlan = 'pro3';
    const res = await request(await makeApp()).get(url());
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('PLAN_REQUIRED');
    expect(h.clientNameOf).not.toHaveBeenCalled();
    expect(h.renderPdf).not.toHaveBeenCalled();
  });

  it('answers 403 to a key without domain:read', async () => {
    scopes = [];
    const res = await request(await makeApp()).get(url());
    expect(res.status).toBe(403);
    expect(h.renderPdf).not.toHaveBeenCalled();
  });

  it('answers 403 to a client account that reaches the route', async () => {
    asClient = true;
    const res = await request(await makeApp()).get(url());
    expect(res.status).toBe(403);
    expect(h.renderPdf).not.toHaveBeenCalled();
  });

  it('answers 400 INVALID_ID to an id that is not a UUID', async () => {
    const res = await request(await makeApp()).get(url('not-a-uuid'));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_ID');
    expect(h.clientNameOf).not.toHaveBeenCalled();
  });

  it('answers a 500 envelope when the render fails, with no message from the error', async () => {
    h.renderPdf.mockRejectedValue(new Error('goto https://secret.example/print failed'));
    const res = await request(await makeApp()).get(url());
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('PDF_FAILED');
    expect(JSON.stringify(res.body)).not.toContain('secret');
    expect(JSON.stringify((console.error as any).mock.calls)).not.toContain('secret');
  });

  describe('after the request timeout answered 408 (the render runs on)', () => {
    const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    async function timedOutApp() {
      const { apiKeyAuth } = await import('../../middleware/apiKeyAuth');
      const server = express();
      server.use(
        '/api/v1',
        (_req: any, res: any, next: any) => {
          setTimeout(() => {
            if (!res.headersSent) res.status(408).json({ code: 'REQUEST_TIMEOUT' });
          }, 10);
          next();
        },
        apiKeyAuth as never,
        router,
      );
      return server;
    }
    const logged = () => JSON.stringify((console.error as any).mock.calls);

    it('a render that succeeds late logs no failure', async () => {
      h.renderPdf.mockImplementation(async () => {
        await later(80);
        return { pdf: Buffer.from('%PDF-1.7 test'), cached: false };
      });
      const res = await request(await timedOutApp()).get(url());
      expect(res.status).toBe(408);
      await later(150);
      expect(logged()).not.toContain('failed');
    });

    it('a render that fails late writes no second answer and throws nothing', async () => {
      h.renderPdf.mockImplementation(async () => {
        await later(80);
        throw new Error('late failure');
      });
      const res = await request(await timedOutApp()).get(url());
      expect(res.status).toBe(408);
      await later(150);
      // Only the real render failure is logged: no "the client report failed" from a thrown second answer.
      expect(logged()).toContain('render failed');
      expect(logged()).not.toContain('API v1 the client report failed');
    });
  });

  it('answers a 500 envelope when a read fails', async () => {
    h.clientNameOf.mockRejectedValue(new Error('secret connection string'));
    const res = await request(await makeApp()).get(url());
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(res.body)).not.toContain('secret');
  });
});

describe('the mount', () => {
  it('mounts after the credential check and the rate limiter in apiV1.ts', () => {
    const src = readFileSync('server/routes/apiV1.ts', 'utf8');
    const mount = src.indexOf('router.use(apiV1ClientsRouter)');
    expect(mount, 'apiV1Clients router is not mounted').toBeGreaterThan(-1);
    expect(mount).toBeGreaterThan(src.indexOf('router.use(apiKeyAuth)'));
    expect(mount).toBeGreaterThan(src.indexOf('router.use(apiRateLimiter)'));
  });
});
