import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

/**
 * The client portal routes with fake reads: the header route reads no site,
 * and each client user has a limit of 120 reads a minute.
 */
const h = vi.hoisted(() => ({
  listClientSites: vi.fn(),
  portalHeader: vi.fn(),
}));

vi.mock('../../db', () => ({ db: {}, pool: {} }));
vi.mock('../../storage', () => ({ storage: {} }));
vi.mock('../../auth', () => ({
  authenticateToken: (req: any, res: any, next: any) => {
    const actor = req.headers['x-test-user'];
    if (!actor) return res.status(401).json({ message: 'no token' });
    req.user = { id: actor };
    req.account = {
      actorId: actor,
      ownerId: 'owner-1',
      role: req.headers['x-test-role'] ?? 'client',
      plan: 'agency25',
      clientId: 'client-1',
      owner: { id: 'owner-1' },
      off: false,
    };
    next();
  },
}));
vi.mock('../clientPortal', () => ({
  listClientSites: h.listClientSites,
  portalHeader: h.portalHeader,
  clientSiteOf: vi.fn(),
  clientSiteScore: vi.fn(),
  clientVisibility: vi.fn(),
  clientGapList: vi.fn(),
  clientBrief: vi.fn(),
}));
vi.mock('../../services/findings/summary', () => ({ getFindingsSummary: vi.fn() }));

import { clientPortalRouter } from './clientPortal';

const HEADER = {
  agency: { label: 'Studio Nord', logo: null, accent: '#0f766e' },
  clientName: 'Acme',
};

const app = express();
app.use(clientPortalRouter);

beforeEach(() => {
  vi.clearAllMocks();
  h.portalHeader.mockResolvedValue(HEADER);
  h.listClientSites.mockResolvedValue([]);
});

describe('GET /api/ee/client/header', () => {
  it('answers the header and reads no site', async () => {
    const res = await request(app).get('/api/ee/client/header').set('x-test-user', 'cu-header');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ header: HEADER });
    expect(h.listClientSites).not.toHaveBeenCalled();
  });

  it('answers 404 to an owner, as the other portal routes do', async () => {
    const res = await request(app)
      .get('/api/ee/client/header')
      .set('x-test-user', 'owner-header')
      .set('x-test-role', 'owner');
    expect(res.status).toBe(404);
  });
});

describe('the portal limit', () => {
  it('lets one client user make 120 reads a minute and answers 429 to the next', async () => {
    for (let i = 0; i < 120; i += 1) {
      const ok = await request(app).get('/api/ee/client').set('x-test-user', 'cu-busy');
      expect(ok.status).toBe(200);
    }
    const res = await request(app).get('/api/ee/client/header').set('x-test-user', 'cu-busy');
    expect(res.status).toBe(429);
    expect(res.body).toEqual({
      code: 'RATE_LIMITED',
      message: 'Too many requests. Try again in a minute.',
    });
    // Another client user has a limit of their own.
    const other = await request(app).get('/api/ee/client').set('x-test-user', 'cu-calm');
    expect(other.status).toBe(200);
  });
});
