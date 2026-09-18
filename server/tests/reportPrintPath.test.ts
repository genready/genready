// Imports from ../utils/reportPrintPath directly - NOT from ../routes/reports.
// reports.ts imports ../db, which throws at import time when DATABASE_URL is
// unset (see server/db.ts), so pulling it into a unit test would reintroduce
// the DB probe this suite must run without. See server/tests/siteReportPdfRoute.test.ts
// for the sibling site-analysis route this mirrors.
import { describe, it, expect } from 'vitest';
import { buildReportPrintPath } from '../utils/reportPrintPath';
import { resolveBranding } from '../utils/pdfBranding';

const agencyUser = {
  id: 'u1',
  name: 'Jane',
  brandName: 'Acme Digital',
  brandLogo: null,
  brandColor: '#1d4ed8',
};

describe('buildReportPrintPath', () => {
  it('carries no branding params for the GenReady variant', () => {
    const b = resolveBranding({ plan: 'pro', user: agencyUser });
    expect(buildReportPrintPath('r1', b)).toBe('/print/report/r1');
  });

  it('passes the brand, colour and client through for white-label', () => {
    const b = resolveBranding({ plan: 'agency', user: agencyUser, clientName: 'Northwind Ltd' });
    const path = buildReportPrintPath('r1', b);
    expect(path).toContain('/print/report/r1?wl=1');
    expect(path).toContain('brand=Acme%20Digital');
    expect(path).toContain('color=%231d4ed8');
    expect(path).toContain('client=Northwind%20Ltd');
  });

  it('encodes spaces as %20, not +, so brand names survive the round trip', () => {
    const b = resolveBranding({ plan: 'agency', user: agencyUser });
    expect(buildReportPrintPath('r1', b)).not.toContain('+');
  });

  it('url-encodes a brand name containing an ampersand', () => {
    const b = resolveBranding({ plan: 'agency', user: { ...agencyUser, brandName: 'A & B' } });
    expect(buildReportPrintPath('r1', b)).toContain('brand=A%20%26%20B');
  });

  it('includes a logo when one is set', () => {
    const b = resolveBranding({
      plan: 'agency',
      user: { ...agencyUser, brandLogo: '/attached_assets/uploads/logos/a.png' },
    });
    expect(buildReportPrintPath('r1', b)).toContain(
      'logo=%2Fattached_assets%2Fuploads%2Flogos%2Fa.png',
    );
  });

  it('omits the client param when no client name is set', () => {
    const b = resolveBranding({ plan: 'agency', user: agencyUser });
    expect(buildReportPrintPath('r1', b)).not.toContain('client=');
  });
});
