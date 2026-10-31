import { test, expect, type Page } from '@playwright/test';
import fs from 'fs';
import path from 'path';

// Same gate as every other spec: without it a bare `npx playwright test` on
// the production host drives production (BASE_URL defaults to localhost:5000).
test.skip(!process.env.E2E_ENABLED, 'Set E2E_ENABLED=1 and BASE_URL to run E2E tests');

/**
 * axe-core against the public pages, at desktop and phone width. Fails on
 * any critical or serious WCAG 2.1 AA violation, which is where the
 * pre-launch audit (checklist DEV-07) found a nameless menu button, low
 * contrast text and code blocks a keyboard could not scroll.
 *
 * axe is injected as a script, so the page's CSP has to be bypassed for the
 * test browser only.
 */

const AXE_SOURCE = fs.readFileSync(
  path.join(process.cwd(), 'node_modules', 'axe-core', 'axe.min.js'),
  'utf8',
);

const PUBLIC_PAGES = [
  '/',
  '/pricing',
  '/for-agencies',
  '/wordpress',
  '/bot',
  '/js-rendering',
  '/docs/api',
  '/docs/mcp',
  '/blog',
  '/help',
];

interface AxeViolation {
  id: string;
  impact: string | null;
  help: string;
  nodes: { target: string[] }[];
}

async function blockingViolations(page: Page): Promise<string[]> {
  await page.addScriptTag({ content: AXE_SOURCE });
  const violations = await page.evaluate(async () => {
    const axe = (
      window as unknown as {
        axe: { run: (...a: unknown[]) => Promise<{ violations: AxeViolation[] }> };
      }
    ).axe;
    const result = await axe.run(document, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
    });
    return result.violations;
  });
  return violations
    .filter((v) => v.impact === 'critical' || v.impact === 'serious')
    .map(
      (v) =>
        `${v.impact} ${v.id} x${v.nodes.length}: ${v.help} (e.g. ${v.nodes[0]?.target.join(' ')})`,
    );
}

for (const viewport of [
  { name: 'desktop', width: 1280, height: 900 },
  { name: 'mobile', width: 390, height: 844 },
]) {
  test.describe(`accessibility at ${viewport.name} width`, () => {
    test.use({
      bypassCSP: true,
      viewport: { width: viewport.width, height: viewport.height },
    });

    for (const pagePath of PUBLIC_PAGES) {
      test(`${pagePath} has no critical or serious violations`, async ({ page }) => {
        await page.goto(pagePath, { waitUntil: 'networkidle' });
        expect(await blockingViolations(page)).toEqual([]);
      });
    }
  });
}
