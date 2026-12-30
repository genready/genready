import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

// GET /api/domains/:id for the owner and for a link viewer of a public
// report (siteReportAccess). Auth and the service layer are mocked.
const { mockReadable, mockReadableRun, mockShare } = vi.hoisted(() => ({
  mockReadable: vi.fn(),
  mockReadableRun: vi.fn(),
  mockShare: vi.fn(),
}));

vi.mock('../auth', async () => {
  const { withOwnerAccount, withMemberAccount } = await import('./helpers/fakeAccount');
  return {
    authenticateToken: (req: any, res: any, next: any) => {
      const id = req.headers['x-test-user'];
      if (!id) return res.status(401).end();
      withOwnerAccount(req, { id, plan: 'pro', email: `${id}@example.com` });
      next();
    },
    optionalAuthenticateToken: (req: any, _res: any, next: any) => {
      const id = req.headers['x-test-user'];
      const memberOf = req.headers['x-test-member-of'];
      if (id && memberOf) withMemberAccount(req, { id }, { id: memberOf, email: 'o@example.com' });
      else if (id) withOwnerAccount(req, { id, plan: 'pro', email: `${id}@example.com` });
      next();
    },
  };
});
// select().from().where().orderBy().limit() gives the next of `answers`, or no rows.
const { chain, answers } = vi.hoisted(() => {
  const answers: unknown[][] = [];
  const chain: any = new Proxy(
    {},
    {
      get: (_t, key) =>
        key === 'then'
          ? undefined
          : key === 'limit'
            ? async () => answers.shift() ?? []
            : () => chain,
    },
  );
  return { chain, answers };
});
vi.mock('../db', () => ({ db: chain }));
vi.mock('../services/domainService', () => ({
  getReadableDomain: mockReadable,
  getReadableSiteAnalysis: mockReadableRun,
  setDomainShared: mockShare,
  getOwnedSiteAnalysis: vi.fn(),
  getDomain: vi.fn(),
}));

import domainsRouter from '../routes/domains';

const DOMAIN = {
  id: '11111111-1111-1111-1111-111111111111',
  userId: 'owner-1',
  hostname: 'example.com',
  clientName: 'Acme Client',
  verificationStatus: 'unverified',
  verificationToken: 'secret-token',
  verificationMethod: 'wordpress',
  connectedVia: 'wordpress',
  pluginVersion: '1.2.0',
  lastSeenAt: '2026-12-20T00:00:00.000Z',
  sharedAt: null as Date | null,
  displayName: 'Example',
  verifiedAt: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  pausedAt: null,
};

function app() {
  const a = express();
  a.use(express.json());
  a.use(domainsRouter);
  return a;
}

describe('GET /api/domains/:id', () => {
  beforeEach(() => {
    mockReadable.mockReset();
    answers.length = 0;
  });

  describe('when the newest run failed', () => {
    const failed = { id: 'run-2', status: 'failed', userId: 'owner-1', createdAt: new Date() };
    const complete = { id: 'run-1', status: 'complete', userId: 'owner-1', discoveredUrls: ['u'] };
    const read = async (access: string) => {
      mockReadable.mockResolvedValue({ domain: DOMAIN, access });
      return (
        await request(app()).get(`/api/domains/${DOMAIN.id}`).set('x-test-user', DOMAIN.userId)
      ).body;
    };

    it('gives the last complete run, and when the next one is possible', async () => {
      answers.push([failed], [complete], [{ createdAt: failed.createdAt }]);
      const body = await read('owner');
      expect(body.latestSiteAnalysis.id).toBe('run-2');
      expect(body.lastCompleteSiteAnalysis).toMatchObject({ id: 'run-1' });
      expect(body.lastCompleteSiteAnalysis).not.toHaveProperty('discoveredUrls');
      expect(body.nextRunRefusal).toEqual({
        error: 'weekly_cap_reached',
        nextAvailable: new Date(failed.createdAt.getTime() + 7 * 24 * 3600 * 1000).toISOString(),
      });
    });

    it('refuses nothing when the run does not count', async () => {
      answers.push([failed], [], []);
      const body = await read('owner');
      expect(body.lastCompleteSiteAnalysis).toBeNull();
      expect(body.nextRunRefusal).toBeNull();
    });

    it('gives a link viewer the report, and nothing about the limits of the account', async () => {
      answers.push([failed], [complete]);
      const body = await read('viewer');
      expect(body.lastCompleteSiteAnalysis).toMatchObject({ id: 'run-1' });
      expect(body.lastCompleteSiteAnalysis).not.toHaveProperty('userId');
      expect(body.nextRunRefusal).toBeNull();
    });
  });

  it.each(['discovering', 'awaiting_curation', 'queued', 'analyzing', 'paused'])(
    'gives the last complete run while the newest one is %s, to the owner and to a link viewer',
    async (status) => {
      for (const access of ['owner', 'viewer']) {
        answers.push(
          [{ id: 'run-2', status, userId: 'owner-1' }],
          [{ id: 'run-1', status: 'complete', userId: 'owner-1', discoveredUrls: ['u'] }],
        );
        mockReadable.mockResolvedValue({ domain: DOMAIN, access });
        const { body } = await request(app())
          .get(`/api/domains/${DOMAIN.id}`)
          .set('x-test-user', DOMAIN.userId);
        expect(body.latestSiteAnalysis.id).toBe('run-2');
        expect(body.lastCompleteSiteAnalysis).toMatchObject({ id: 'run-1' });
        expect(body.lastCompleteSiteAnalysis.discoveredUrls ?? null).toBeNull();
        expect(body.nextRunRefusal).toBeNull();
      }
    },
  );

  it('adds neither when the newest run is complete', async () => {
    answers.push([{ id: 'run-1', status: 'complete', userId: 'owner-1' }]);
    mockReadable.mockResolvedValue({ domain: DOMAIN, access: 'owner' });
    const { body } = await request(app())
      .get(`/api/domains/${DOMAIN.id}`)
      .set('x-test-user', DOMAIN.userId);
    expect(body).toMatchObject({ lastCompleteSiteAnalysis: null, nextRunRefusal: null });
  });

  it('gives a link viewer the report without owner fields', async () => {
    mockReadable.mockResolvedValue({ domain: DOMAIN, access: 'viewer' });
    const res = await request(app()).get(`/api/domains/${DOMAIN.id}`);
    expect(res.status).toBe(200);
    expect(res.body.isOwner).toBe(false);
    expect(res.body.domain.hostname).toBe('example.com');
    // The full list: a new column of the table must not reach the readers unseen.
    expect(Object.keys(res.body.domain).sort()).toEqual([
      'createdAt',
      'displayName',
      'hostname',
      'id',
      'pausedAt',
      'verificationStatus',
      'verifiedAt',
    ]);
    expect(res.body).not.toHaveProperty('sharing');
    expect(mockReadable).toHaveBeenCalledWith(DOMAIN.id, undefined);
  });

  it('keeps the stored error of a failed scan from a link viewer', async () => {
    const failed = { id: 'run-2', status: 'failed', userId: 'owner-1', errorMessage: 'pg: secret' };
    for (const access of ['viewer', 'owner']) {
      answers.splice(0, answers.length, [failed], [], []);
      mockReadable.mockResolvedValue({ domain: DOMAIN, access });
      const res = await request(app())
        .get(`/api/domains/${DOMAIN.id}`)
        .set('x-test-user', DOMAIN.userId);
      expect(res.body.latestSiteAnalysis.errorMessage).toBe(
        access === 'owner' ? 'pg: secret' : null,
      );
    }
  });

  it('tells only the owner if the site is shared', async () => {
    mockReadable.mockResolvedValue({ domain: DOMAIN, access: 'owner' });
    const read = async () =>
      (await request(app()).get(`/api/domains/${DOMAIN.id}`).set('x-test-user', DOMAIN.userId)).body
        .sharing;
    expect(await read()).toEqual({ on: false, canStop: false });
    mockReadable.mockResolvedValue({
      domain: { ...DOMAIN, sharedAt: new Date() },
      access: 'owner',
    });
    expect(await read()).toEqual({ on: true, canStop: true });
  });

  it('gives the owner the full domain', async () => {
    mockReadable.mockResolvedValue({ domain: DOMAIN, access: 'owner' });
    const res = await request(app())
      .get(`/api/domains/${DOMAIN.id}`)
      .set('x-test-user', DOMAIN.userId);
    expect(res.body.isOwner).toBe(true);
    expect(res.body.domain.verificationToken).toBe('secret-token');
  });

  it('asks a signed-out visitor of a private site to sign in (401)', async () => {
    mockReadable.mockResolvedValue(null);
    const res = await request(app()).get(`/api/domains/${DOMAIN.id}`);
    expect(res.status).toBe(401);
  });

  it('answers 404 to a signed-in visitor of a private site', async () => {
    mockReadable.mockResolvedValue(null);
    const res = await request(app()).get(`/api/domains/${DOMAIN.id}`).set('x-test-user', 'u2');
    expect(res.status).toBe(404);
    expect(mockReadable).toHaveBeenCalledWith(DOMAIN.id, 'u2');
  });

  it('reads a site as the owner when a team member asks', async () => {
    mockReadable.mockImplementation(async (_id: string, viewerId?: string) =>
      viewerId === DOMAIN.userId ? { domain: DOMAIN, access: 'owner' } : null,
    );
    const res = await request(app())
      .get(`/api/domains/${DOMAIN.id}`)
      .set('x-test-user', 'member-1')
      .set('x-test-member-of', DOMAIN.userId);
    expect(res.status).toBe(200);
    expect(res.body.isOwner).toBe(true);
    expect(mockReadable).toHaveBeenCalledWith(DOMAIN.id, DOMAIN.userId);
  });

  it('answers 404 to the owner of another account', async () => {
    mockReadable.mockImplementation(async (_id: string, viewerId?: string) =>
      viewerId === DOMAIN.userId ? { domain: DOMAIN, access: 'owner' } : null,
    );
    const res = await request(app())
      .get(`/api/domains/${DOMAIN.id}`)
      .set('x-test-user', 'other-owner');
    expect(res.status).toBe(404);
    expect(mockReadable).toHaveBeenCalledWith(DOMAIN.id, 'other-owner');
  });

  it('still needs a login to change the site', async () => {
    const res = await request(app()).delete(`/api/domains/${DOMAIN.id}`);
    expect(res.status).toBe(401);
  });
});

describe('PUT /api/domains/:id/sharing', () => {
  const put = (body: object, user?: string) => {
    const req = request(app()).put(`/api/domains/${DOMAIN.id}/sharing`);
    return (user ? req.set('x-test-user', user) : req).send(body);
  };
  beforeEach(() => mockShare.mockReset());

  it('starts and stops the sharing of an own site', async () => {
    mockShare.mockResolvedValueOnce({ ...DOMAIN, sharedAt: new Date() });
    const on = await put({ on: true }, DOMAIN.userId);
    expect(on.status).toBe(200);
    expect(on.body).toEqual({ sharing: { on: true, canStop: true } });
    expect(mockShare).toHaveBeenCalledWith(DOMAIN.id, DOMAIN.userId, true);

    mockShare.mockResolvedValueOnce({ ...DOMAIN, sharedAt: null });
    const off = await put({ on: false }, DOMAIN.userId);
    expect(off.body).toEqual({ sharing: { on: false, canStop: false } });
    expect(mockShare).toHaveBeenLastCalledWith(DOMAIN.id, DOMAIN.userId, false);
  });

  it('answers 404 for a site of another account', async () => {
    mockShare.mockResolvedValue(null);
    expect((await put({ on: true }, 'other-owner')).status).toBe(404);
    expect(mockShare).toHaveBeenCalledWith(DOMAIN.id, 'other-owner', true);
  });

  it('needs a login and a valid body', async () => {
    expect((await put({ on: true })).status).toBe(401);
    expect((await put({ on: 'yes' }, DOMAIN.userId)).status).toBe(400);
    expect((await put({}, DOMAIN.userId)).status).toBe(400);
    expect(mockShare).not.toHaveBeenCalled();
  });
});

describe('GET /api/site-analyses/:id for a link viewer', () => {
  it('has no owner, settings or stored error', async () => {
    mockReadableRun.mockResolvedValue({
      run: {
        id: 'run-1',
        status: 'failed',
        userId: 'owner-1',
        apiKeyId: 'key-1',
        autoCuration: { maxPages: 5 },
        errorMessage: 'pg: secret',
        discoveredUrls: ['https://example.com/hidden'],
      },
      access: 'viewer',
    });
    const res = await request(app()).get(`/api/site-analyses/${DOMAIN.id}`);
    expect(res.status).toBe(200);
    for (const field of ['userId', 'apiKeyId', 'autoCuration']) {
      expect(res.body.siteAnalysis).not.toHaveProperty(field);
    }
    expect(res.body.siteAnalysis.errorMessage).toBeNull();
    expect(res.body.siteAnalysis.discoveredUrls).toBeNull();
  });
});
