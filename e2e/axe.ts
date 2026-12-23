import fs from 'fs';
import path from 'path';
import type { Page } from '@playwright/test';

/**
 * axe-core for the specs. axe is injected as a script, so a spec that calls this
 * needs `test.use({ bypassCSP: true })`.
 */
const AXE_SOURCE = fs.readFileSync(
  path.join(process.cwd(), 'node_modules', 'axe-core', 'axe.min.js'),
  'utf8',
);

interface AxeViolation {
  id: string;
  impact: string | null;
  help: string;
  nodes: { target: string[] }[];
}

/** Critical and serious WCAG 2.1 AA violations of the page, or of the part that `selector` names. */
export async function blockingViolations(page: Page, selector?: string): Promise<string[]> {
  await page.addScriptTag({ content: AXE_SOURCE });
  const violations = await page.evaluate(async (part) => {
    const axe = (
      window as unknown as {
        axe: { run: (...a: unknown[]) => Promise<{ violations: AxeViolation[] }> };
      }
    ).axe;
    // axe throws when no element matches the selector.
    const result = await axe.run(part ?? document, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
    });
    return result.violations;
  }, selector);
  return violations
    .filter((v) => v.impact === 'critical' || v.impact === 'serious')
    .map(
      (v) =>
        `${v.impact} ${v.id} x${v.nodes.length}: ${v.help} (e.g. ${v.nodes[0]?.target.join(' ')})`,
    );
}
