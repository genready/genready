import fs from 'fs';
import path from 'path';

/**
 * Preload hints for a page's own chunks, from Vite's build manifest.
 *
 * Every page is split into its own chunk (client/src/lib/split-route.tsx).
 * Without a hint, the browser only discovers a page chunk after the main
 * bundle has downloaded and run, a second round trip before the page can
 * hydrate. A `<link rel="modulepreload">` in the HTML lets both download at
 * once.
 */

export interface ManifestChunk {
  file: string;
  imports?: string[];
  dynamicImports?: string[];
  css?: string[];
  isEntry?: boolean;
  isDynamicEntry?: boolean;
}

/** Keys are source paths relative to the Vite root (client/), e.g. `src/pages/pricing.tsx`. */
export type ViteManifest = Record<string, ManifestChunk>;

/** `<distPublicDir>/.vite/manifest.json`, or null when the build has none. */
export function readManifest(distPublicDir: string): ViteManifest | null {
  try {
    return JSON.parse(
      fs.readFileSync(path.join(distPublicDir, '.vite', 'manifest.json'), 'utf-8'),
    ) as ViteManifest;
  } catch {
    return null;
  }
}

/**
 * modulepreload tags for each module's chunk and every chunk it statically
 * imports, plus their CSS. The entry and whatever it imports statically are
 * skipped: the page's own `<script type="module">` already loads those.
 * Dynamic imports are skipped too; they load on demand.
 */
export function preloadTags(manifest: ViteManifest | null, ...moduleKeys: string[]): string {
  if (!manifest || !moduleKeys.some((key) => manifest[key])) return '';

  const loadedByEntry = new Set<string>();
  const markEntry = (key: string) => {
    if (loadedByEntry.has(key) || !manifest[key]) return;
    loadedByEntry.add(key);
    for (const dep of manifest[key].imports ?? []) markEntry(dep);
  };
  for (const [key, chunk] of Object.entries(manifest)) {
    if (chunk.isEntry) markEntry(key);
  }

  const js: string[] = [];
  const css: string[] = [];
  const seen = new Set<string>();
  const visit = (key: string) => {
    if (seen.has(key) || loadedByEntry.has(key)) return;
    const chunk = manifest[key];
    if (!chunk) return;
    seen.add(key);
    js.push(chunk.file);
    for (const file of chunk.css ?? []) if (!css.includes(file)) css.push(file);
    for (const dep of chunk.imports ?? []) visit(dep);
  };
  for (const key of moduleKeys) visit(key);

  return [
    ...css.map((file) => `<link rel="stylesheet" crossorigin href="/${file}">`),
    ...js.map((file) => `<link rel="modulepreload" crossorigin href="/${file}">`),
  ].join('');
}
