import { describe, expect, it } from 'vitest';
import {
  appReportPath,
  publicReportPath,
  reportIdIn,
  reportPathFor,
  SCANS_PATH,
  SITE_PARTS,
  siteIdIn,
  sitePath,
  siteScanPath,
  SITES_PATH,
  usesAppLayout,
} from './app-paths';

describe('the addresses of the app', () => {
  it('has one address for each part of a site, and Overview has no last segment', () => {
    expect(sitePath('7')).toBe('/dashboard/domains/7');
    expect(sitePath('7', 'overview')).toBe('/dashboard/domains/7');
    expect(sitePath('7', 'agent-readiness')).toBe('/dashboard/domains/7/agent-readiness');
    expect(SITE_PARTS).toEqual([
      'overview',
      'visibility',
      'search',
      'bots',
      'issues',
      'pages',
      'agent-readiness',
      'settings',
    ]);
  });

  it('has the lists, the site scan and the page report under /dashboard', () => {
    expect(SITES_PATH).toBe('/dashboard/domains');
    expect(SCANS_PATH).toBe('/dashboard/scans');
    expect(siteScanPath('7', '9')).toBe('/dashboard/domains/7/analyze?sa=9');
    expect(appReportPath('a')).toBe('/dashboard/report/a');
    expect(publicReportPath('a')).toBe('/report/a');
  });
});

describe('reportPathFor', () => {
  it('keeps a signed-in person in the app and gives a visitor the public address', () => {
    expect(reportPathFor('a', true)).toBe('/dashboard/report/a');
    expect(reportPathFor('a', false)).toBe('/report/a');
  });
});

describe('the site and the report of an address', () => {
  it('reads the id as it is written', () => {
    expect(siteIdIn('/dashboard/domains/7aB')).toBe('7aB');
    expect(siteIdIn('/Dashboard/Domains/7/issues')).toBe('7');
    expect(reportIdIn('/dashboard/report/aB')).toBe('aB');
  });

  it('is undefined on another page', () => {
    expect(siteIdIn('/dashboard/domains')).toBeUndefined();
    expect(siteIdIn('/domains/7')).toBeUndefined();
    expect(reportIdIn('/report/a')).toBeUndefined();
  });
});

describe('usesAppLayout', () => {
  it.each([
    '/dashboard',
    '/dashboard/scans',
    '/dashboard/domains/7/bots',
    '/dashboard/report/a',
    '/profile',
    '/profile/billing',
    '/settings/team',
    '/clients',
    '/scheduled-scans',
    '/api-keys',
    '/connected-apps',
    '/Dashboard',
    '/clients/',
  ])('%s has the app layout', (p) => expect(usesAppLayout(p)).toBe(true));

  it.each([
    '/',
    '/report/a',
    '/domains',
    '/domains/7',
    '/client',
    '/client/sites/7',
    '/settings',
    '/admin',
    '/print/report/a',
    '/clients-x',
  ])('%s has not', (p) => expect(usesAppLayout(p)).toBe(false));
});
