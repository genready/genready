/**
 * Download filename for a PDF export:
 * <brand-slug>-ai-readiness-<domain>-<YYYY-MM-DD>.pdf
 *
 * The slug comes from resolved branding, so a white-label export never lands
 * in a client's downloads folder carrying our name. The date makes repeat
 * exports of the same site sort and diff naturally.
 */
export function pdfExportFilename(
  brandSlug: string,
  url: string,
  createdAt?: Date | string | null,
): string {
  let domain = 'unknown';
  try {
    domain = new URL(url).hostname.replace(/[^a-zA-Z0-9.-]/g, '');
  } catch {
    // keep 'unknown'
  }

  const parsed = createdAt ? new Date(createdAt) : new Date();
  const date = Number.isNaN(parsed.getTime())
    ? new Date().toISOString().slice(0, 10)
    : parsed.toISOString().slice(0, 10);

  return `${brandSlug}-ai-readiness-${domain}-${date}.pdf`;
}
