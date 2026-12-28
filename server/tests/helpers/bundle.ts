import { build, type Plugin } from 'esbuild';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '../../..');

/**
 * A folder outside the project with server files, bundled with the settings
 * of build-server.js. Never `dist/`: on the production host the app runs from it.
 */
export async function bundleTo(
  prefix: string,
  entry: string | Record<string, string>,
  { plugins = [] }: { plugins?: Plugin[] } = {},
): Promise<string> {
  const folder = mkdtempSync(path.join(tmpdir(), prefix));
  mkdirSync(path.join(folder, 'dist'));
  writeFileSync(path.join(folder, 'package.json'), '{"type":"module"}');
  symlinkSync(path.join(ROOT, 'node_modules'), path.join(folder, 'node_modules'));
  const entries = typeof entry === 'string' ? { [path.parse(entry).name]: entry } : entry;
  await build({
    entryPoints: Object.fromEntries(
      Object.entries(entries).map(([name, file]) => [name, path.join(ROOT, file)]),
    ),
    bundle: true,
    platform: 'node',
    format: 'esm',
    packages: 'external',
    external: [path.join(ROOT, 'server/vite.ts'), path.join(ROOT, 'server/vite')],
    outdir: path.join(folder, 'dist'),
    logLevel: 'silent',
    plugins,
  });
  return folder;
}
