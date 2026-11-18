/**
 * Deletes hashed asset files that old builds left in dist/public/assets.
 *
 * Vite keeps dist/public between builds (emptyOutDir: false in
 * vite.config.ts), so the running server and open browser tabs can still load
 * the previous build's files during and after a deploy. This step runs after
 * `vite build` and removes files older than KEEP_DAYS that the new build does
 * not use. Every file the new build writes has a fresh mtime, so it is never
 * removed here, whether or not the manifest names it.
 *
 * Usage: node scripts/prune-assets.cjs [dist/public folder]
 */
const fs = require('fs');
const path = require('path');
const { KEEP_DAYS, manifestFiles, staleAssets } = require('./build-outcome.cjs');

// An optional folder argument is for tests on a copy.
const publicDir = path.resolve(process.argv[2] || path.join(__dirname, '..', 'dist', 'public'));
const assetsDir = path.join(publicDir, 'assets');
const manifestPath = path.join(publicDir, '.vite', 'manifest.json');

if (!fs.existsSync(manifestPath) || !fs.existsSync(assetsDir)) {
  console.log('[prune-assets] No manifest or assets folder: nothing to prune.');
  process.exit(0);
}

const keep = manifestFiles(JSON.parse(fs.readFileSync(manifestPath, 'utf-8')));
const files = fs
  .readdirSync(assetsDir, { withFileTypes: true })
  .filter((d) => d.isFile())
  .map((d) => ({ name: d.name, mtimeMs: fs.statSync(path.join(assetsDir, d.name)).mtimeMs }));

const stale = staleAssets(files, keep);
for (const name of stale) fs.rmSync(path.join(assetsDir, name), { force: true });
console.log(
  `[prune-assets] Kept ${files.length - stale.length} files, deleted ${stale.length} older than ${KEEP_DAYS} days that the build does not use.`,
);
