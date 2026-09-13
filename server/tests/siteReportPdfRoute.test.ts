// Imports from ../utils/sitePrintPath directly - NOT from ../routes/domains.
// domains.ts imports ../db, which throws at import time when DATABASE_URL is
// unset (see server/db.ts), so pulling it into a unit test would reintroduce
// the DB probe this suite must run without. buildSitePrintPath and
// siteReportFilename live in the pure module for exactly this reason;
// domains.ts re-exports them so its documented public shape is unchanged.
import { describe, it, expect } from 'vitest';
import { buildSitePrintPath, siteReportFilename } from '../utils/sitePrintPath';
import { resolveBranding } from '../utils/pdfBranding';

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
