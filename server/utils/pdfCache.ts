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
import { createHash } from 'crypto';
import path from 'path';

export const PDF_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

/**
 * Bump whenever the rendered PDF layout changes (print CSS, cover page,
 * templates) so cached PDFs from the old layout stop being served.
 * v2: 2026-07-08 print-layout overhaul (help-panel band, 2-col score card,
 * checklist footer removal).
 * v3: 2026-09-12 shared print-document layer (slot-driven cover, brand-aware
 * title/filename).
 */
export const PDF_CACHE_VERSION = 3;

const CACHE_DIR = path.join(process.cwd(), 'cache', 'pdfs');

/**
 * A short hash of the client build's Vite manifest. PDFs are rendered from the
 * built print pages, so a deploy that changes them changes the manifest and
 * this tag, and old cache entries simply stop matching (the TTL sweep removes
 * them). PDF_CACHE_VERSION alone relied on someone remembering to bump it.
 */
export function buildTagFor(manifest: string | null): string {
  return manifest ? createHash('sha256').update(manifest).digest('hex').slice(0, 8) : 'dev';
}

let buildTag: string | null = null;
function currentBuildTag(): string {
  if (buildTag === null) {
    try {
      buildTag = buildTagFor(
        fs.readFileSync(
          path.join(process.cwd(), 'dist', 'public', '.vite', 'manifest.json'),
          'utf8',
        ),
      );
    } catch {
      buildTag = buildTagFor(null);
    }
  }
  return buildTag;
}

/** The layout part of a cache filename: manual version plus build tag. */
export function pdfCacheVersionTag(): string {
  return `v${PDF_CACHE_VERSION}-${currentBuildTag()}`;
}

function sanitizeSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, '_');
}

export interface PdfCacheKey {
  /** Document kind, so a report, a site analysis and a client report with the same id cannot collide. */
  kind: 'report' | 'site' | 'client';
  id: string;
  userId: string | undefined | null;
  whiteLabel: boolean;
  /** Short hash of the branding slots; busts the cache when branding changes. */
  brandTag?: string;
}

export function pdfCacheFilename(key: PdfCacheKey): string {
  const user = sanitizeSegment(key.userId || 'anon');
  const variant = key.whiteLabel
    ? `wl${key.brandTag ? `-${sanitizeSegment(key.brandTag)}` : ''}`
    : 'std';
  return `${key.kind}.${sanitizeSegment(key.id)}.${user}.${variant}.${pdfCacheVersionTag()}.pdf`;
}

export function isExpiredCacheEntry(mtimeMs: number, nowMs: number): boolean {
  return nowMs - mtimeMs > PDF_CACHE_TTL_MS;
}

export function pdfCachePath(key: PdfCacheKey): string {
  return path.join(CACHE_DIR, pdfCacheFilename(key));
}

/** Returns the cached PDF, or null on miss. Never throws. */
export async function readCachedPdf(key: PdfCacheKey): Promise<Buffer | null> {
  try {
    return await fs.promises.readFile(pdfCachePath(key));
  } catch {
    return null;
  }
}

/** Best-effort write; caching failures must never fail the request. */
export async function writeCachedPdf(key: PdfCacheKey, pdf: Buffer): Promise<void> {
  try {
    await fs.promises.mkdir(CACHE_DIR, { recursive: true });
    await fs.promises.writeFile(pdfCachePath(key), pdf);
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

/**
 * Remove every cached PDF rendered for one user, across all cache versions.
 * Used when an account is deleted: white-label PDFs carry the agency's brand
 * and client names, so they must not outlive the account. The user id is the
 * third dot-separated segment of every cache filename (see pdfCacheFilename).
 */
export async function removeCachedPdfsForUser(
  userId: string,
  dir: string = CACHE_DIR,
): Promise<void> {
  const owner = sanitizeSegment(userId);
  let entries: string[];
  try {
    entries = await fs.promises.readdir(dir);
  } catch {
    return; // No cache yet, so nothing to remove.
  }
  await Promise.all(
    entries
      .filter((name) => name.split('.')[2] === owner)
      .map((name) => fs.promises.unlink(path.join(dir, name)).catch(() => {})),
  );
}

/**
 * Remove the cached PDFs of one client report, for every data version and
 * brand. A deleted client leaves files that nothing serves any more, but they
 * hold its name and its sites. The file name is
 * client.<clientId>-<version>.<ownerId>.<variant>.<layout>.pdf (see
 * pdfCacheFilename). The owner id is checked too, so another owner's files
 * are never touched. Never throws.
 */
export async function removeCachedPdfsForClient(
  ownerId: string,
  clientId: string,
  dir: string = CACHE_DIR,
): Promise<void> {
  const owner = sanitizeSegment(ownerId);
  const prefix = `${sanitizeSegment(clientId)}-`;
  let entries: string[];
  try {
    entries = await fs.promises.readdir(dir);
  } catch {
    return; // No cache yet, so nothing to remove.
  }
  await Promise.all(
    entries
      .filter((name) => {
        const [kind, id, user] = name.split('.');
        return kind === 'client' && id?.startsWith(prefix) && user === owner;
      })
      .map((name) => fs.promises.unlink(path.join(dir, name)).catch(() => {})),
  );
}
