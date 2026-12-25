import { build } from 'esbuild';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));

await build({
  // The server, and the command line of a self-hosted copy (dist/cli.js).
  entryPoints: [resolve(__dirname, 'server/index.ts'), resolve(__dirname, 'server/cli.ts')],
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
