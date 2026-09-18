/**
 * Print path builder for the single-page report PDF - the report-route
 * mirror of buildSitePrintPath in ./sitePrintPath.ts.
 *
 * Deliberately pure - importing only from ./pdfBranding (types) - so a test
 * can exercise it without dragging in Express, storage, auth, or ../db
 * (which throws at import time when DATABASE_URL is unset). See
 * server/utils/sitePrintPath.ts for the sibling site-analysis route this
 * mirrors.
 *
 * Consumed by server/routes/reports.ts.
 */
import type { ResolvedBranding } from './pdfBranding';

export function buildReportPrintPath(jobId: string, branding: ResolvedBranding): string {
  const base = `/print/report/${jobId}`;
  if (branding.variant !== 'whitelabel') return base;

  const params = new URLSearchParams({
    wl: '1',
    brand: branding.footerLabel,
    color: branding.accent,
  });
  if (branding.wordmark.kind === 'logo') params.set('logo', branding.wordmark.src);
  if (branding.clientName) params.set('client', branding.clientName);
  // URLSearchParams encodes spaces as '+', which the print route would read
  // back as a literal plus. %20 keeps brand names intact.
  return `${base}?${params.toString().replace(/\+/g, '%20')}`;
}
