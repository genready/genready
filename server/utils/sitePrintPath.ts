/**
 * Print path and filename helpers for the Site Health Report PDF.
 *
 * Deliberately pure - importing only from ../utils/pdfBranding (types) and
 * ../utils/pdfFilename - so a test can exercise them without dragging in
 * Express, storage, auth, or ../db (which throws at import time when
 * DATABASE_URL is unset). See server/utils/brandingValidation.ts for the
 * same pattern applied to the branding zod schemas.
 *
 * Consumed by server/routes/domains.ts, which re-exports both functions so
 * the route module keeps its documented public shape.
 */
import type { ResolvedBranding } from './pdfBranding';
import { pdfExportFilename } from './pdfFilename';

/**
 * The branding part of a print path: "" for the GenReady variant, else
 * "?wl=1&brand=...". Shared by every print document.
 */
export function brandingQuery(branding: ResolvedBranding): string {
  if (branding.variant !== 'whitelabel') return '';

  const params = new URLSearchParams({
    wl: '1',
    brand: branding.footerLabel,
    color: branding.accent,
  });
  if (branding.wordmark.kind === 'logo') params.set('logo', branding.wordmark.src);
  if (branding.clientName) params.set('client', branding.clientName);
  // URLSearchParams encodes spaces as '+', which the print route would read
  // back as a literal plus. %20 keeps brand names intact.
  return `?${params.toString().replace(/\+/g, '%20')}`;
}

export function buildSitePrintPath(analysisId: string, branding: ResolvedBranding): string {
  return `/print/site-analysis/${analysisId}${brandingQuery(branding)}`;
}

export function siteReportFilename(
  branding: ResolvedBranding,
  hostname: string,
  completedAt: Date | string | null,
): string {
  return pdfExportFilename(branding.filenameSlug, `https://${hostname}`, completedAt);
}
