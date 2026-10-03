import type { Plugin } from 'vite';

/**
 * V8 explicit compile hint (Chrome 136+): a file starting with this comment
 * has all its functions compiled eagerly, on a background thread while the
 * file streams in. Other browsers ignore it.
 * https://v8.dev/blog/explicit-compile-hints
 */
export const COMPILE_HINT = '//# allFunctionsCalledOnLoad';

/**
 * Prepends the hint to a chunk's code. A source map shifts down one line with
 * it: in the `mappings` string each `;` starts the next generated line.
 */
export function withCompileHint(code: string, mappings?: string) {
  if (code.startsWith(COMPILE_HINT)) return { code, mappings };
  return {
    code: `${COMPILE_HINT}\n${code}`,
    mappings: mappings === undefined ? undefined : `;${mappings}`,
  };
}

/**
 * Marks the client entry chunk (React, router, query client, motion) for
 * eager compilation. Without it, V8 compiled those functions lazily on the
 * main thread during hydration: ~90ms of a ~200ms homepage hydration task on
 * a 4x-throttled phone profile.
 *
 * Entry chunk only. The page chunks are small, and the V8 team warns that
 * compiling code that never runs costs time and memory.
 *
 * Ordering is the hard part. Two things happen in Vite's own generateBundle
 * hooks: import analysis prepends a `__vite__mapDeps` line to the entry, and
 * vite-plugin-compression2 (attached to vite:manifest) writes the .gz/.br
 * copies Caddy serves. The hint has to land after the first and before the
 * second, so it runs chained onto vite:build-import-analysis, the same way the
 * compression plugin chains onto vite:manifest.
 */
type BundleLike = Record<string, { type: string } & Record<string, any>>;

export function addHintToEntries(bundle: BundleLike): void {
  for (const chunk of Object.values(bundle)) {
    if (chunk.type !== 'chunk' || !chunk.isEntry) continue;
    const mapAsset = bundle[`${chunk.fileName}.map`];
    const map = mapAsset?.type === 'asset' ? JSON.parse(String(mapAsset.source)) : undefined;
    const hinted = withCompileHint(chunk.code, map?.mappings);
    chunk.code = hinted.code;
    if (chunk.map && hinted.mappings !== undefined) chunk.map.mappings = hinted.mappings;
    if (mapAsset?.type === 'asset' && map) {
      mapAsset.source = JSON.stringify({ ...map, mappings: hinted.mappings });
    }
  }
}

export function compileHints(): Plugin {
  return {
    name: 'genready:compile-hints',
    apply: 'build',
    configResolved(config) {
      if (config.build.ssr) return;
      const analysis = config.plugins.find((p) => p.name === 'vite:build-import-analysis');
      if (!analysis) throw new Error('[compile-hints] vite:build-import-analysis not found');
      const original = analysis.generateBundle;
      const run = typeof original === 'function' ? original : original?.handler;
      const chained = async function (this: unknown, ...args: unknown[]) {
        if (run) await (run as (...a: unknown[]) => unknown).apply(this, args);
        addHintToEntries(args[1] as BundleLike);
      };
      (analysis as { generateBundle: unknown }).generateBundle =
        original && typeof original === 'object' ? { ...original, handler: chained } : chained;
    },
  };
}
