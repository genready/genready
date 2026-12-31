import { build } from 'esbuild';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { execFileSync } from 'child_process';
import { readFileSync } from 'fs';

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * Which release this is, for the errors that the server stores. The deploy
 * gives the commit, because its build folder has no .git. The build of the
 * image has no .git and no git, so it takes the version.
 */
function releaseName() {
  if (process.env.GENREADY_COMMIT) return process.env.GENREADY_COMMIT;
  try {
    return execFileSync('git', ['rev-parse', '--short=8', 'HEAD'], {
      cwd: __dirname,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf8')).version;
  }
}

await build({
  // The server, the command line of a self-hosted copy (dist/cli.js), and the
  // process that the server starts for very large pages (dist/pageProcess.js).
  entryPoints: {
    index: resolve(__dirname, 'server/index.ts'),
    cli: resolve(__dirname, 'server/cli.ts'),
    pageProcess: resolve(__dirname, 'server/workers/analysis/pageProcess.entry.ts'),
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  outdir: resolve(__dirname, 'dist'),
  packages: 'external',
  external: [resolve(__dirname, 'server/vite.ts'), resolve(__dirname, 'server/vite')],
  define: { __APP_COMMIT__: JSON.stringify(releaseName()) },
  logLevel: 'info',
})
  .then(() => {
    console.log('✓ Server bundle created successfully (Vite excluded from production build)');
  })
  .catch((error) => {
    console.error('✗ Build failed:', error);
    process.exit(1);
  });
