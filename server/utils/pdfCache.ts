/**
 * Filesystem cache for generated report PDFs.
 *
 * Reports are immutable once complete, but the rendered PDF is NOT purely a
 * function of the report: the score-history page is user-scoped
 * (/api/history filters by requester) and white-label branding comes from
 * the requesting user. So entries are keyed by (report, user, variant).
 *
 * Entries older than PDF_CACHE_TTL_MS are swept once at module init.
 */
import fs from 'fs';
import path from 'path';

export const PDF_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

/**
 * Bump whenever the rendered PDF layout changes (print CSS, cover page,
 * templates) so cached PDFs from the old layout stop being served.
 * v2: 2026-07-08 print-layout overhaul (help-panel band, 2-col score card,
 * checklist footer removal).
 */
export const PDF_CACHE_VERSION = 2;

const CACHE_DIR = path.join(process.cwd(), 'cache', 'pdfs');

function sanitizeSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, '_');
}

export function pdfCacheFilename(
  jobId: string,
  userId: string | undefined | null,
  whiteLabel: boolean,
  /** Short hash of the brand name/logo; busts the cache when branding changes. */
  brandTag?: string,
): string {
  const user = sanitizeSegment(userId || 'anon');
  const variant = whiteLabel ? `wl${brandTag ? `-${sanitizeSegment(brandTag)}` : ''}` : 'std';
  return `${sanitizeSegment(jobId)}.${user}.${variant}.v${PDF_CACHE_VERSION}.pdf`;
}

export function isExpiredCacheEntry(mtimeMs: number, nowMs: number): boolean {
  return nowMs - mtimeMs > PDF_CACHE_TTL_MS;
}

export function pdfCachePath(
  jobId: string,
  userId: string | undefined | null,
  whiteLabel: boolean,
  brandTag?: string,
): string {
  return path.join(CACHE_DIR, pdfCacheFilename(jobId, userId, whiteLabel, brandTag));
}

/** Returns the cached PDF, or null on miss. Never throws. */
export async function readCachedPdf(
  jobId: string,
  userId: string | undefined | null,
  whiteLabel: boolean,
  brandTag?: string,
): Promise<Buffer | null> {
  try {
    return await fs.promises.readFile(pdfCachePath(jobId, userId, whiteLabel, brandTag));
  } catch {
    return null;
  }
}

/** Best-effort write; caching failures must never fail the request. */
export async function writeCachedPdf(
  jobId: string,
  userId: string | undefined | null,
  whiteLabel: boolean,
  pdf: Buffer,
  brandTag?: string,
): Promise<void> {
  try {
    await fs.promises.mkdir(CACHE_DIR, { recursive: true });
    await fs.promises.writeFile(pdfCachePath(jobId, userId, whiteLabel, brandTag), pdf);
  } catch {
    // Non-critical.
  }
}

/** Delete expired entries. Called once at server start; failures are ignored. */
export async function sweepPdfCache(nowMs: number = Date.now()): Promise<void> {
  try {
    const entries = await fs.promises.readdir(CACHE_DIR);
    await Promise.all(
      entries.map(async (name) => {
        try {
          const filePath = path.join(CACHE_DIR, name);
          const stat = await fs.promises.stat(filePath);
          if (isExpiredCacheEntry(stat.mtimeMs, nowMs)) {
            await fs.promises.unlink(filePath);
          }
        } catch {
          // Ignore races/permission issues per entry.
        }
      }),
    );
  } catch {
    // Cache dir may not exist yet.
  }
}
