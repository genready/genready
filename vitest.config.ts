import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  resolve: {
    alias: {
      '@shared': path.resolve(__dirname, 'shared'),
      '@': path.resolve(__dirname, 'client', 'src'),
      '@assets': path.resolve(__dirname, 'attached_assets'),
    },
  },
  test: {
    globals: true,
    environment: 'node',
    include: [
      'server/**/*.test.ts',
      'shared/**/*.test.ts',
      'client/src/**/*.test.ts',
      'client/src/**/*.test.tsx',
    ],
    exclude: ['node_modules', 'dist'],
    testTimeout: 10000,
    coverage: {
      provider: 'v8',
      include: ['server/**', 'shared/**', 'client/src/lib/**', 'client/src/hooks/**'],
      exclude: ['**/*.test.ts', '**/tests/**', '**/*.sql'],
      reporter: ['text-summary', 'html'],
      // Ratchet thresholds: set just below the measured baseline
      // (2026-09-11 after the false-positive audit added unit tests for error
      // detection, the crawlability gates, fetch timing, schema validation,
      // filler words and semantic cohesion: 40.6% stmts / 36.8% branches /
      // 36.7% funcs / 40.2% lines). CI fails if coverage drops below these;
      // raise them as coverage grows.
      thresholds: {
        statements: 39,
        branches: 35,
        functions: 35,
        lines: 39,
      },
    },
  },
});
