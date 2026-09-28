import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { compression } from 'vite-plugin-compression2';
import path from 'path';

export default defineConfig({
  plugins: [
    react(),
    // Pre-compress assets at build time (gzip + brotli)
    compression({ algorithms: ['gzip'], exclude: [/\.(png|jpg|jpeg|gif|webp)$/i] }),
    compression({ algorithms: ['brotliCompress'], exclude: [/\.(png|jpg|jpeg|gif|webp)$/i] }),
  ],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'client', 'src'),
      '@shared': path.resolve(import.meta.dirname, 'shared'),
      '@assets': path.resolve(import.meta.dirname, 'attached_assets'),
    },
  },
  root: path.resolve(import.meta.dirname, 'client'),
  build: {
    outDir: path.resolve(import.meta.dirname, 'dist/public'),
    emptyOutDir: true,
    // Maps are written for debugging on the host but not referenced from the
    // bundles, and server/static.ts refuses to serve them.
    sourcemap: 'hidden',
    // .vite/manifest.json: lets the server hint each page's chunk (server/ssr/assetManifest.ts).
    manifest: true,
  },
  server: {
    fs: {
      strict: true,
      deny: ['**/.*'],
    },
  },
});
