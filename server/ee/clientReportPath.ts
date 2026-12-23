/**
 * Print path and filename of the client report PDF. Pure: it imports only
 * types and the path helpers, so a test needs no Express, no database and no
 * auth. The same pattern as server/utils/sitePrintPath.ts.
 */
import { z } from 'zod';
import type { ResolvedBranding } from '../utils/pdfBranding';
import { brandingQuery } from '../utils/sitePrintPath';

const uuid = z.string().uuid();
const MAX_NAME_SLUG = 40;

/** The path of the print page of the client report, with the branding of the agency. Throws for an id that is not a uuid. */
export function buildClientReportPrintPath(clientId: string, branding: ResolvedBranding): string {
  return `/print/client-report/${uuid.parse(clientId)}${brandingQuery(branding)}`;
}

/** Lower case letters, digits and single hyphens. At most 40 characters. */
function slugOf(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, MAX_NAME_SLUG)
    .replace(/-+$/, '');
  return slug || 'client';
}

/** <brand-slug>-client-report-<client>-<period end>.pdf. The client name never reaches the header as it is. */
export function clientReportFilename(
  branding: ResolvedBranding,
  clientName: string,
  periodEnd: string,
): string {
  return `${branding.filenameSlug}-client-report-${slugOf(clientName)}-${periodEnd}.pdf`;
}
