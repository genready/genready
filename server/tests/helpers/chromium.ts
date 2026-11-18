import { existsSync } from 'node:fs';
import { chromium } from 'playwright-chromium';

/**
 * Whether the browser tests can run. A local checkout without the browser
 * skips them. CI must never skip them: they hold the SSRF redirect guard, and
 * a skipped suite still reports green. So a CI run without the browser fails.
 */
export function chromiumAvailable(
  env: Record<string, string | undefined>,
  installed: boolean,
): boolean {
  if (installed) return true;
  if (env.CI) {
    throw new Error(
      'Chromium is not installed, so the browser tests cannot run. ' +
        'In CI they must run: check the playwright-chromium install step.',
    );
  }
  return false;
}

export const hasChromium = chromiumAvailable(process.env, existsSync(chromium.executablePath()));
