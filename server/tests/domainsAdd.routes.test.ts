import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';

// Mock '../auth' directly (the real module boots the live app) and the
// service layer, so only the route's mapping of results to responses runs.
const { mockEnsure, mockRefreshAfterAdd } = vi.hoisted(() => ({
  mockEnsure: vi.fn(),
  mockRefreshAfterAdd: vi.fn(),
}));

vi.mock('../auth', () => ({
  authenticateToken: (req: any, _res: any, next: any) => {
    withOwnerAccount(req, { id: 'u1', plan: 'pro' });
    next();
  },
  optionalAuthenticateToken: (_req: any, _res: any, next: any) => next(),
}));
vi.mock('../db', () => ({ db: {} }));
vi.mock('../services/domainService', () => ({
  ensureDomainForUser: mockEnsure,
  listDomainsForUser: vi.fn(),
  listLatestSiteRunsForUser: vi.fn(),
  attachLatestScores: vi.fn(),
  getDomain: vi.fn(),
  archiveDomain: vi.fn(),
  runVerification: vi.fn(),
  updateDomainClientName: vi.fn(),
  getOwnedSiteAnalysis: vi.fn(),
}));

vi.mock('../services/searchConsole/connections', () => ({
  refreshAfterDomainAdded: mockRefreshAfterAdd,
}));

import domainsRouter from '../routes/domains';
import { withOwnerAccount } from './helpers/fakeAccount';

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use(domainsRouter);
  return app;
}

describe('POST /api/domains', () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    mockEnsure.mockReset();
    mockRefreshAfterAdd.mockReset();
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => errorSpy.mockRestore());

  const post = (body: unknown = { hostname: 'example.com' }) =>
    request(makeApp())
      .post('/api/domains')
      .send(body as object);

  it('201 with the new domain', async () => {
    mockEnsure.mockResolvedValue({ ok: true, domain: { id: 'd1' }, created: true });
    const res = await post({ hostname: 'example.com', displayName: 'Ex' });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ domain: { id: 'd1' } });
    expect(mockEnsure).toHaveBeenCalledWith({
      userId: 'u1',
      plan: 'pro',
      trialEndsAt: null,
      hostname: 'example.com',
      displayName: 'Ex',
    });
    expect(mockRefreshAfterAdd).toHaveBeenCalledWith('u1');
  });

  it('409 domain_already_added with the existing id', async () => {
    mockEnsure.mockResolvedValue({ ok: true, domain: { id: 'd1' }, created: false });
    const res = await post();
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: 'domain_already_added', domainId: 'd1' });
    expect(mockRefreshAfterAdd).not.toHaveBeenCalled();
  });

  it('402 domain_limit_reached with the plan', async () => {
    mockEnsure.mockResolvedValue({
      ok: false,
      reason: 'limit_reached',
      plan: 'pro',
      limit: 3,
      trial: false,
      trialEndsAt: null,
    });
    const res = await post();
    expect(res.status).toBe(402);
    expect(res.body).toEqual({
      error: 'domain_limit_reached',
      plan: 'pro',
      limit: 3,
      trial: false,
      trialEndsAt: null,
    });
  });

  it('402 domain_limit_reached during an Agency trial carries the trial and its end date', async () => {
    const trialEnd = new Date('2026-12-27T00:00:00.000Z');
    mockEnsure.mockResolvedValue({
      ok: false,
      reason: 'limit_reached',
      plan: 'agency25',
      limit: 10,
      trial: true,
      trialEndsAt: trialEnd,
    });
    const res = await post();
    expect(res.status).toBe(402);
    expect(res.body).toEqual({
      error: 'domain_limit_reached',
      plan: 'agency25',
      limit: 10,
      trial: true,
      trialEndsAt: trialEnd.toISOString(),
    });
  });

  it('409 verified_elsewhere', async () => {
    mockEnsure.mockResolvedValue({ ok: false, reason: 'verified_elsewhere' });
    const res = await post();
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: 'verified_elsewhere' });
  });

  it('400 invalid input for an invalid hostname', async () => {
    mockEnsure.mockResolvedValue({ ok: false, reason: 'invalid_hostname' });
    const res = await post({ hostname: 'not a domain' });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'invalid input' });
  });

  it('400 for a body that fails the schema', async () => {
    const res = await post({ hostname: 'x' });
    expect(res.status).toBe(400);
    expect(mockEnsure).not.toHaveBeenCalled();
  });

  it('500 internal_error without the raw message when the database fails', async () => {
    mockEnsure.mockRejectedValue(new Error('connection to ep-secret.neon.tech refused'));
    const res = await post();
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'internal_error' });
    expect(JSON.stringify(res.body)).not.toContain('neon');
    expect(errorSpy).toHaveBeenCalled();
  });
});
