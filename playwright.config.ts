import { defineConfig, devices } from '@playwright/test';

// E2E specs live in `e2e/` and run against an already-running server at
// BASE_URL (default localhost:5000) - there is deliberately no `webServer`
// block so the suite stays decoupled from how the app is booted (dev, prod,
// or a preview deploy). Every spec is skip-gated behind E2E_ENABLED so this
// config is inert unless you opt in.
//
// Auth: tests that need a logged-in session read a saved Playwright
// storageState from E2E_STORAGE_STATE (a JSON file you capture once). This
// sidesteps the login form's Turnstile challenge and CSRF handshake.
const BASE_URL = process.env.BASE_URL ?? 'http://localhost:5000';
const storageState = process.env.E2E_STORAGE_STATE || undefined;

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: [['list']],
  use: {
    baseURL: BASE_URL,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], storageState },
    },
  ],
});
