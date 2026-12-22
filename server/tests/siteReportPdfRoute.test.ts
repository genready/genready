// Imports from ../utils/sitePrintPath directly - NOT from ../routes/domains.
// domains.ts imports ../db, which throws at import time when DATABASE_URL is
// unset (see server/db.ts), so pulling it into a unit test would reintroduce
// the DB probe this suite must run without. buildSitePrintPath and
// siteReportFilename live in the pure module for exactly this reason;
// domains.ts re-exports them so its documented public shape is unchanged.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { buildSitePrintPath, siteReportFilename } from '../utils/sitePrintPath';
import { resolveBranding } from '../utils/pdfBranding';

// The route tests at the end run the real PDF route with fakes for the
// database, the renderer and the lookups. They are the only part of this file
// that imports the route module.
const h = vi.hoisted(() => ({
  renderPdf: vi.fn(),
  getOwnedSiteAnalysis: vi.fn(),
  getDomain: vi.fn(),
  clientNameForDomain: vi.fn(),
}));

vi.mock('../auth', () => ({
  authenticateToken: (req: any, _res: any, next: any) => {
    withOwnerAccount(req, {
      id: 'u1',
      plan: 'agency10',
      role: 'user',
      name: 'Jane',
      brandName: 'Acme Digital',
      brandLogo: null,
      brandColor: '#1d4ed8',
    });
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
  getDomain: h.getDomain,
  archiveDomain: vi.fn(),
  runVerification: vi.fn(),
  updateDomainClientName: vi.fn(),
  getOwnedSiteAnalysis: h.getOwnedSiteAnalysis,
  getReadableDomain: vi.fn(),
  getReadableSiteAnalysis: vi.fn(),
}));
vi.mock('../services/pdfRender', () => ({ renderPdf: h.renderPdf }));
vi.mock('../middleware/pdfRateLimit', () => ({
  pdfExportLimiter: (_req: any, _res: any, next: any) => next(),
}));
vi.mock('../ee/clients', () => ({
  clientOfDomains: vi.fn(async () => new Map()),
  clientNameForDomain: h.clientNameForDomain,
}));
vi.mock('../services/searchConsole/connections', () => ({ refreshAfterDomainAdded: vi.fn() }));

import { withOwnerAccount } from './helpers/fakeAccount';

const agencyUser = {
  id: 'u1',
  name: 'Jane',
  brandName: 'Acme Digital',
  brandLogo: null,
  brandColor: '#1d4ed8',
};

describe('buildSitePrintPath', () => {
  it('carries no branding params for the GenReady variant', () => {
    const b = resolveBranding({ plan: 'pro', user: agencyUser });
    expect(buildSitePrintPath('a1', b)).toBe('/print/site-analysis/a1');
  });

  it('passes the brand, colour and client through for white-label', () => {
    const b = resolveBranding({ plan: 'agency', user: agencyUser, clientName: 'Northwind Ltd' });
    const path = buildSitePrintPath('a1', b);
    expect(path).toContain('/print/site-analysis/a1?wl=1');
    expect(path).toContain('brand=Acme%20Digital');
    expect(path).toContain('color=%231d4ed8');
    expect(path).toContain('client=Northwind%20Ltd');
  });

  it('encodes spaces as %20, not +, so brand names survive the round trip', () => {
    const b = resolveBranding({ plan: 'agency', user: agencyUser });
    expect(buildSitePrintPath('a1', b)).not.toContain('+');
  });

  it('url-encodes a brand name containing an ampersand', () => {
    const b = resolveBranding({ plan: 'agency', user: { ...agencyUser, brandName: 'A & B' } });
    expect(buildSitePrintPath('a1', b)).toContain('brand=A%20%26%20B');
  });

  it('includes a logo when one is set', () => {
    const b = resolveBranding({
      plan: 'agency',
      user: { ...agencyUser, brandLogo: '/attached_assets/uploads/logos/a.png' },
    });
    expect(buildSitePrintPath('a1', b)).toContain(
      'logo=%2Fattached_assets%2Fuploads%2Flogos%2Fa.png',
    );
  });
});

describe('siteReportFilename', () => {
  it('brands the filename and never says genready for white-label', () => {
    const b = resolveBranding({ plan: 'agency', user: agencyUser });
    expect(siteReportFilename(b, 'example.com', '2026-09-12T10:00:00Z')).toBe(
      'acme-digital-ai-readiness-example.com-2026-09-12.pdf',
    );
  });

  it('says genready for the GenReady variant', () => {
    const b = resolveBranding({ plan: 'pro', user: agencyUser });
    expect(siteReportFilename(b, 'example.com', '2026-09-12T10:00:00Z')).toContain('genready-');
  });
});

describe('GET /api/site-analyses/:id/pdf: the client name on the cover', () => {
  const ID = '9b2f6f0e-1111-4111-8111-000000000001';
  const site = (over: Record<string, unknown> = {}) => ({
    id: 'd1',
    hostname: 'example.com',
    clientName: 'Old',
    displayName: null,
    ...over,
  });
  const download = async () => {
    const { default: domainsRouter } = await import('../routes/domains');
    const app = express();
    app.use(domainsRouter);
    return request(app).get(`/api/site-analyses/${ID}/pdf`);
  };
  /** The client name that the renderer got, in the branding and in the print path. */
  const printed = () => {
    const call = h.renderPdf.mock.calls[0][0] as {
      branding: { clientName: string | null };
      printPath: string;
    };
    return { name: call.branding.clientName, path: call.printPath };
  };

  beforeEach(() => {
    vi.resetAllMocks();
    h.getOwnedSiteAnalysis.mockResolvedValue({
      id: ID,
      userId: 'u1',
      domainId: 'd1',
      status: 'complete',
      completedAt: new Date('2026-12-01T10:00:00Z'),
    });
    h.getDomain.mockResolvedValue(site());
    h.clientNameForDomain.mockResolvedValue(null);
    h.renderPdf.mockResolvedValue({ pdf: Buffer.from('%PDF'), cached: false });
  });

  it('prints the name of the client when the site is in one, and ignores client_name', async () => {
    h.clientNameForDomain.mockResolvedValue('Acme');
    const res = await download();
    expect(res.status).toBe(200);
    expect(h.clientNameForDomain).toHaveBeenCalledWith('d1');
    expect(printed().name).toBe('Acme');
    expect(printed().path).toContain('client=Acme');
    expect(printed().path).not.toContain('Old');
  });

  it('prints client_name when the site has no client', async () => {
    const res = await download();
    expect(res.status).toBe(200);
    expect(printed().name).toBe('Old');
    expect(printed().path).toContain('client=Old');
  });

  it('falls back to the display name, then to no client line', async () => {
    h.getDomain.mockResolvedValue(site({ clientName: null, displayName: 'Shop' }));
    await download();
    expect(printed().name).toBe('Shop');
    h.renderPdf.mockClear();
    h.getDomain.mockResolvedValue(site({ clientName: null, displayName: null }));
    await download();
    expect(printed().name).toBeNull();
  });
});
