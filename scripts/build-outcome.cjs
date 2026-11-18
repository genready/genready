/**
 * Decisions the build makes about keeping production running while it
 * writes into the dist/ folder the live PM2 process serves from.
 *
 * The running server reads index.html and the Vite manifest once, at start.
 * Until PM2 restarts it, every page it sends points at the previous build's
 * hashed asset files. Vite therefore no longer empties dist/public before a
 * build (vite.config.ts), and prune-assets.cjs removes old files only after
 * KEEP_DAYS. Browser tabs opened before a deploy also lazy-load old chunks.
 */

/** Old asset files stay this long after a newer build stops using them. */
const KEEP_DAYS = 7;
/** Prerender stops the deploy only when more than this share of pages fail. */
const MAX_FAILED_SHARE = 0.5;

/**
 * Prerendered pages are a fallback below SSR, so a few failed pages are a
 * warning. Most pages failing means the new server does not serve pages:
 * the deploy must stop before PM2 restarts into it.
 */
function prerenderExitCode({ succeeded, failed }) {
  const total = succeeded + failed;
  if (total === 0) return 1;
  return failed / total > MAX_FAILED_SHARE ? 1 : 0;
}

/** File names (without the assets/ folder) that a Vite manifest uses. */
function manifestFiles(manifest) {
  const files = new Set();
  const add = (p) => {
    if (typeof p === 'string') files.add(p.replace(/^.*\//, ''));
  };
  for (const entry of Object.values(manifest)) {
    add(entry.file);
    for (const p of entry.css ?? []) add(p);
    for (const p of entry.assets ?? []) add(p);
  }
  return files;
}

/** The base file a compressed copy or source map belongs to. */
function baseName(name) {
  return name.replace(/\.(gz|br|map)$/, '');
}

/**
 * Asset files to delete: older than KEEP_DAYS and not used by the current
 * build, together with their .gz, .br and .map copies.
 */
function staleAssets(files, keep, now = Date.now()) {
  const cutoff = now - KEEP_DAYS * 24 * 60 * 60 * 1000;
  return files.filter((f) => f.mtimeMs < cutoff && !keep.has(baseName(f.name))).map((f) => f.name);
}

module.exports = { KEEP_DAYS, MAX_FAILED_SHARE, prerenderExitCode, manifestFiles, staleAssets };
