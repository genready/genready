import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

// GET /api/domains/:id for the owner and for a link viewer of a public
// report (siteReportAccess). Auth and the service layer are mocked.
const { mockReadable } = vi.hoisted(() => ({ mockReadable: vi.fn() }));

vi.mock('../auth', async () => {
  const { withOwnerAccount, withMemberAccount } = await import('./helpers/fakeAccount');
  return {
    authenticateToken: (_req: any, res: any) => res.status(401).end(),
    optionalAuthenticateToken: (req: any, _res: any, next: any) => {
      const id = req.headers['x-test-user'];
      const memberOf = req.headers['x-test-member-of'];
      if (id && memberOf) withMemberAccount(req, { id }, { id: memberOf });
      else if (id) withOwnerAccount(req, { id, plan: 'pro' });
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
  getReadableSiteAnalysis: vi.fn(),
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
};

function app() {
  const a = express();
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

  it('adds neither when the newest run is complete', async () => {
    answers.push([{ id: 'run-1', status: 'complete', userId: 'owner-1' }]);
    mockReadable.mockResolvedValue({ domain: DOMAIN, access: 'owner' });
    const { body } = await request(app()).get(`/api/domains/${DOMAIN.id}`);
    expect(body).toMatchObject({ lastCompleteSiteAnalysis: null, nextRunRefusal: null });
  });

  it('gives a link viewer the report without owner fields', async () => {
    mockReadable.mockResolvedValue({ domain: DOMAIN, access: 'viewer' });
    const res = await request(app()).get(`/api/domains/${DOMAIN.id}`);
    expect(res.status).toBe(200);
    expect(res.body.isOwner).toBe(false);
    expect(res.body.domain.hostname).toBe('example.com');
    expect(res.body.domain).not.toHaveProperty('verificationToken');
    expect(res.body.domain).not.toHaveProperty('userId');
    expect(res.body.domain).not.toHaveProperty('clientName');
    expect(mockReadable).toHaveBeenCalledWith(DOMAIN.id, undefined);
  });

  it('gives the owner the full domain', async () => {
    mockReadable.mockResolvedValue({ domain: DOMAIN, access: 'owner' });
    const res = await request(app()).get(`/api/domains/${DOMAIN.id}`);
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
