import { describe, expect, it } from 'vitest';
import { resolveBranding } from '../utils/pdfBranding';
import { buildClientReportPrintPath, clientReportFilename } from './clientReportPath';

const CLIENT = '22222222-2222-4222-8222-222222222222';
const agency = { id: 'u1', name: 'Owner', brandName: 'North Star', brandColor: '#112233' };

describe('buildClientReportPrintPath', () => {
  it('has the white-label query of the site print path', () => {
    const branding = resolveBranding({ plan: 'agency25', user: agency, clientName: 'Acme & Co' });
    const path = buildClientReportPrintPath(CLIENT, branding);
    const [base, query] = path.split('?');
    expect(base).toBe(`/print/client-report/${CLIENT}`);
    const params = new URLSearchParams(query);
    expect(params.get('wl')).toBe('1');
    expect(params.get('brand')).toBe(branding.footerLabel);
    expect(params.get('color')).toBe('#112233');
    expect(params.get('client')).toBe('Acme & Co');
    expect(path).not.toContain('+');
  });

  it('adds the logo when the agency has one', () => {
    const branding = resolveBranding({
      plan: 'agency25',
      user: { ...agency, brandLogo: 'https://cdn.example.com/logo.png' },
    });
    const params = new URLSearchParams(buildClientReportPrintPath(CLIENT, branding).split('?')[1]);
    expect(params.get('logo')).toBe('https://cdn.example.com/logo.png');
  });

  it('has no query for the GenReady variant', () => {
    const branding = resolveBranding({ plan: 'free', user: agency });
    expect(buildClientReportPrintPath(CLIENT, branding)).toBe(`/print/client-report/${CLIENT}`);
  });

  it('refuses an id that is not a uuid', () => {
    const branding = resolveBranding({ plan: 'agency25', user: agency });
    expect(() => buildClientReportPrintPath('../x?y', branding)).toThrow();
  });
});

describe('clientReportFilename', () => {
  const branding = resolveBranding({ plan: 'agency25', user: agency });

  it('has the brand slug, the client and the end of the period', () => {
    expect(clientReportFilename(branding, 'Acme Widgets Inc.', '2026-12-22')).toBe(
      `${branding.filenameSlug}-client-report-acme-widgets-inc-2026-12-22.pdf`,
    );
  });

  it('holds only safe characters for any client name', () => {
    const name = clientReportFilename(
      branding,
      '"; rm -rf /\r\nX-Evil: 1 \u00e9\u4e2d',
      '2026-12-22',
    );
    expect(name).toMatch(/^[a-z0-9._-]+$/i);
    expect(name.endsWith('-2026-12-22.pdf')).toBe(true);
  });

  it('falls back when the name has no usable character, and cuts a long name', () => {
    expect(clientReportFilename(branding, '\u4e2d\u6587', '2026-12-22')).toContain(
      '-client-report-client-',
    );
    expect(clientReportFilename(branding, 'a'.repeat(300), '2026-12-22').length).toBeLessThan(120);
  });
});
