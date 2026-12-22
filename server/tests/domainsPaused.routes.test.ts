import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

// 3c: a paused site starts no paid analysis. The routes answer 409 SITE_PAUSED
// before the plan gate and before any run is created.
const { mockGetDomain, mockCanStart, mockCanRescan, mockStartDiscovery, mockStartRescan } =
  vi.hoisted(() => ({
    mockGetDomain: vi.fn(),
    mockCanStart: vi.fn(),
    mockCanRescan: vi.fn(),
    mockStartDiscovery: vi.fn(),
    mockStartRescan: vi.fn(),
  }));

vi.mock('../auth', () => ({
  authenticateToken: (req: any, _res: any, next: any) => {
    withOwnerAccount(req, { id: 'u1', plan: 'pro', trialEndsAt: null });
    next();
  },
  optionalAuthenticateToken: (_req: any, _res: any, next: any) => next(),
}));
vi.mock('../db', () => ({ db: {} }));
vi.mock('../services/domainService', () => ({
  ensureDomainForUser: vi.fn(),
  listDomainsForUser: vi.fn(),
  listLatestSiteRunsForUser: vi.fn(),
  attachLatestScores: vi.fn(),
  getDomain: mockGetDomain,
  archiveDomain: vi.fn(),
  runVerification: vi.fn(),
  updateDomainClientName: vi.fn(),
  getOwnedSiteAnalysis: vi.fn(),
  getReadableDomain: vi.fn(),
  getReadableSiteAnalysis: vi.fn(),
}));
vi.mock('../services/usageService', () => ({
  canStartSiteAnalysis: mockCanStart,
  canStartRescan: mockCanRescan,
  resolveEffectivePlan: vi.fn(),
}));
vi.mock('../services/siteAnalysisService', () => ({
  startDiscovery: mockStartDiscovery,
  submitCuration: vi.fn(),
  submitSectionCuration: vi.fn(),
}));
vi.mock('../services/siteRescan', () => ({ startRescan: mockStartRescan }));
vi.mock('../workers/siteAnalysisWorker', () => ({
  startSiteAnalysis: vi.fn(),
  resumeSiteAnalysis: vi.fn(),
}));
vi.mock('../services/searchConsole/connections', () => ({ refreshAfterDomainAdded: vi.fn() }));

import domainsRouter from '../routes/domains';
import { withOwnerAccount } from './helpers/fakeAccount';

const app = () => {
  const a = express();
  a.use(express.json());
  a.use(domainsRouter);
  return a;
};
const MESSAGE =
  'This site is paused. Your plan has fewer sites than your account. Pick the sites to keep on the Sites page.';

describe('a paused site on the analysis routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetDomain.mockResolvedValue({ id: 'd1', userId: 'u1', pausedAt: new Date() });
  });

  it('answers 409 SITE_PAUSED to a site analysis', async () => {
    const res = await request(app()).post('/api/domains/d1/site-analyses').send({});
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: 'SITE_PAUSED', message: MESSAGE });
    expect(mockCanStart).not.toHaveBeenCalled();
    expect(mockStartDiscovery).not.toHaveBeenCalled();
  });

  it('answers 409 SITE_PAUSED to a targeted analysis', async () => {
    const res = await request(app())
      .post('/api/domains/d1/targeted-analyses')
      .send({ urls: ['https://example.com/a'] });
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: 'SITE_PAUSED', message: MESSAGE });
    expect(mockCanRescan).not.toHaveBeenCalled();
    expect(mockStartRescan).not.toHaveBeenCalled();
  });

  it('still starts a site analysis for an active site', async () => {
    mockGetDomain.mockResolvedValue({ id: 'd1', userId: 'u1', pausedAt: null });
    mockCanStart.mockResolvedValue({ allowed: true });
    mockStartDiscovery.mockResolvedValue({ siteAnalysisId: 'sa1' });
    const res = await request(app()).post('/api/domains/d1/site-analyses').send({});
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ siteAnalysisId: 'sa1' });
  });
});
