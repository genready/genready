/**
 * Download filename for a PDF export: genready-report-<domain>-<YYYY-MM-DD>.pdf.
 * The date makes repeat exports of the same site sort and diff naturally.
 */
export function pdfExportFilename(url: string, createdAt?: Date | string | null): string {
  let domain = 'unknown';
  try {
    domain = new URL(url).hostname.replace(/[^a-zA-Z0-9.-]/g, '_');
  } catch {
    // keep 'unknown'
  }

  const parsed = createdAt ? new Date(createdAt) : new Date();
  const date = Number.isNaN(parsed.getTime())
    ? new Date().toISOString().slice(0, 10)
    : parsed.toISOString().slice(0, 10);

  return `genready-report-${domain}-${date}.pdf`;
}
