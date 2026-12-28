import { build } from 'esbuild';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));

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
  logLevel: 'info',
})
  .then(() => {
    console.log('✓ Server bundle created successfully (Vite excluded from production build)');
  })
  .catch((error) => {
    console.error('✗ Build failed:', error);
    process.exit(1);
  });
