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
      'build-plugins/**/*.test.ts',
      'scripts/**/*.test.ts',
      'client/src/**/*.test.ts',
      'client/src/**/*.test.tsx',
    ],
    exclude: ['node_modules', 'dist'],
    testTimeout: 10000,
    // Node 25+ ships a global localStorage that is undefined without
    // --localstorage-file. It shadows the jsdom localStorage in
    // `@vitest-environment jsdom` tests, so turn it off in the workers.
    execArgv: ['--no-webstorage'],
    coverage: {
      provider: 'v8',
      include: ['server/**', 'shared/**', 'client/src/lib/**', 'client/src/hooks/**'],
      exclude: ['**/*.test.ts', '**/tests/**', '**/*.sql'],
      reporter: ['text-summary', 'html'],
      // Ratchet thresholds: set just below the measured baseline
      // (CI on 2026-11-18: 65.6% stmts / 59.4% branches / 63.2% funcs /
      // 65.8% lines). CI fails if coverage drops below these; raise them as
      // coverage grows. A threshold far below the baseline lets tests be
      // deleted without CI noticing.
      thresholds: {
        statements: 64,
        branches: 58,
        functions: 62,
        lines: 64,
      },
    },
  },
});
