import { SITE_PART_NAMES, type SitePartName } from '@shared/siteParts';

/**
 * The addresses of the signed-in app. Links and redirects use these functions,
 * so an address is written in one place. The texts say "site", the addresses
 * keep "domains".
 */
export const SITES_PATH = '/dashboard/domains';
export const SCANS_PATH = '/dashboard/scans';

export type SitePart = 'overview' | SitePartName;
export const SITE_PARTS: readonly SitePart[] = ['overview', ...SITE_PART_NAMES];

/** A part of a site. Overview is the address of the site itself. */
export function sitePath(id: string, part: SitePart = 'overview'): string {
  const site = `${SITES_PATH}/${id}`;
  return part === 'overview' ? site : `${site}/${part}`;
}

/** The progress of one site scan. */
export function siteScanPath(id: string, siteAnalysisId: string): string {
  return `${sitePath(id)}/analyze?sa=${siteAnalysisId}`;
}

/** A page report of the signed-in person. */
export function appReportPath(id: string): string {
  return `/dashboard/report/${id}`;
}

/** The same report for everyone else: visitors, and people who get a link. */
export function publicReportPath(id: string): string {
  return `/report/${id}`;
}

const APP_LAYOUT_PREFIXES: readonly string[] = [
  '/dashboard',
  '/profile',
  '/settings/team',
  '/clients',
  '/scheduled-scans',
  '/api-keys',
  '/connected-apps',
];

/** True for the pages that layouts/dashboard-layout.tsx renders. */
export function usesAppLayout(pathname: string): boolean {
  const path = pathname.toLowerCase();
  return APP_LAYOUT_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}
