import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';

// Removing a site frees a place under the plan limit, so a paused site must
// resume at once. The route calls applySiteLimit after the archive.
const { mockArchive, mockApply } = vi.hoisted(() => ({
  mockArchive: vi.fn(),
  mockApply: vi.fn(),
}));

vi.mock('../auth', () => ({
  authenticateToken: (req: any, _res: any, next: any) => {
    withOwnerAccount(req, { id: 'u1', plan: 'pro3', trialEndsAt: null });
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
  getDomain: vi.fn(),
  archiveDomain: mockArchive,
  runVerification: vi.fn(),
  updateDomainClientName: vi.fn(),
  getOwnedSiteAnalysis: vi.fn(),
}));
vi.mock('../services/siteLimit', () => ({ applySiteLimit: mockApply }));
vi.mock('../services/searchConsole/connections', () => ({ refreshAfterDomainAdded: vi.fn() }));

import domainsRouter from '../routes/domains';
import { withOwnerAccount } from './helpers/fakeAccount';

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use(domainsRouter);
  return app;
}

describe('DELETE /api/domains/:id', () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    mockArchive.mockReset().mockResolvedValue(undefined);
    mockApply.mockReset().mockResolvedValue({ paused: [], resumed: ['d9'] });
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => errorSpy.mockRestore());

  it('archives the site, then applies the site limit so a paused site resumes', async () => {
    const res = await request(makeApp()).delete('/api/domains/d1');
    expect(res.status).toBe(204);
    expect(mockArchive).toHaveBeenCalledWith('d1', 'u1');
    expect(mockApply).toHaveBeenCalledWith('u1');
    expect(mockArchive.mock.invocationCallOrder[0]).toBeLessThan(
      mockApply.mock.invocationCallOrder[0],
    );
  });

  it('still answers 204 when applying the limit fails', async () => {
    mockApply.mockRejectedValue(new Error('db down'));
    const res = await request(makeApp()).delete('/api/domains/d1');
    expect(res.status).toBe(204);
    expect(errorSpy).toHaveBeenCalled();
  });
});
