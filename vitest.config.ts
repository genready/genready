import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  resolve: {
    alias: {
      '@shared': path.resolve(__dirname, 'shared'),
      '@': path.resolve(__dirname, 'client', 'src'),
    },
  },
  test: {
    globals: true,
    environment: 'node',
    include: ['server/**/*.test.ts', 'shared/**/*.test.ts', 'client/src/**/*.test.ts'],
    exclude: ['node_modules', 'dist'],
    testTimeout: 10000,
    coverage: {
      provider: 'v8',
      include: ['server/**', 'shared/**', 'client/src/lib/**', 'client/src/hooks/**'],
      exclude: ['**/*.test.ts', '**/tests/**', '**/*.sql'],
      reporter: ['text-summary', 'html'],
      // Ratchet thresholds: set just below the measured baseline
      // (2026-07-19: 22.7% stmts / 19.7% branches / 17.7% funcs).
      // CI fails if coverage drops below these; raise them as coverage grows.
      thresholds: {
        statements: 22,
        branches: 19,
        functions: 17,
        lines: 22,
      },
    },
  },
});
