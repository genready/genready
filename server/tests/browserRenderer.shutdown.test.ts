/**
 * A restart must not cut scans short. PM2 stops the app with SIGINT, and the
 * app then waits for running scans before it exits (gracefulShutdown in
 * server/index.ts). Playwright's launch defaults install their own SIGINT,
 * SIGTERM and SIGHUP handlers, which close the browser and exit the process
 * with code 130 at once: the wait never happened, and every scan in a render
 * failed as "Analysis timed out or was interrupted".
 */
import { existsSync } from 'node:fs';
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { chromium } from 'playwright-chromium';

const hasChromium = existsSync(chromium.executablePath());
const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;

describe.skipIf(!hasChromium)('browser lifetime on shutdown', () => {
  beforeAll(() => {
    vi.stubEnv('PLAYWRIGHT_ENABLED', 'true');
  });

  afterAll(async () => {
    const { closeBrowser } = await import('../services/browserRenderer');
    await closeBrowser?.();
  });

  it('leaves the exit to the app: starting the browser adds no signal handler', async () => {
    const { getBrowser } = await import('../services/browserRenderer');
    const before = SIGNALS.map((signal) => process.listenerCount(signal));
    await getBrowser();
    expect(SIGNALS.map((signal) => process.listenerCount(signal))).toEqual(before);
  });

  it('does not close the browser on SIGTERM by itself, while scans may still render', async () => {
    const before = process.listenerCount('SIGTERM');
    vi.resetModules();
    await import('../services/browserRenderer');
    expect(process.listenerCount('SIGTERM')).toBe(before);
  });

  it('closes the browser when the app asks, after the scans are done', async () => {
    const { getBrowser, closeBrowser, getBrowserRendererStatus } =
      await import('../services/browserRenderer');
    const browser = await getBrowser();
    await closeBrowser();
    expect(browser.isConnected()).toBe(false);
    expect(getBrowserRendererStatus().browserRunning).toBe(false);
  });
});
