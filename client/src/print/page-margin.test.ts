import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * The print frame must not declare a margin in its `@page` rule.
 *
 * server/services/pdfRender.ts passes margins to page.pdf() and draws the
 * running header and footer inside those margin boxes. A margin declared in
 * `@page` overrides the pdf() option, so the document lays out edge to edge
 * while the header still draws at the top - stamping the brand name over the
 * first heading of every page. It shipped that way once: the brand name
 * printed on top of the "Website Screenshot" heading.
 *
 * Nothing else would catch it. The renderer's options still look correct,
 * every render test passes because the DOM is fine, and the damage only
 * appears in the rasterised PDF. So this asserts on the source.
 */
const FRAME = join(__dirname, 'PrintDocumentFrame.tsx');

/**
 * Strip block comments before scanning. The fix's own comment quotes the
 * broken rule to explain it, and a guard that cannot tell code from prose
 * would forbid documenting the bug it exists to prevent.
 */
function code(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '');
}

describe('print frame @page rule', () => {
  it('declares no margin, leaving it to the PDF renderer', () => {
    const source = code(readFileSync(FRAME, 'utf8'));
    const atPage = source.match(/@page\s*\{[^}]*\}/g) ?? [];

    expect(atPage.length).toBeGreaterThan(0);
    for (const rule of atPage) {
      expect(rule, `@page must not set a margin: ${rule}`).not.toMatch(/\bmargin\b/);
    }
  });

  it('still fixes the page size, which does not conflict with pdf() margins', () => {
    const source = code(readFileSync(FRAME, 'utf8'));
    expect(source).toMatch(/@page\s*\{[^}]*size:\s*A4/);
  });

  it('would catch the regression it exists for', () => {
    // Proves the guard can fail: the shipped-and-broken rule must trip it.
    const broken = '@page { size: A4; margin: 0; }';
    const atPage = code(broken).match(/@page\s*\{[^}]*\}/g) ?? [];
    expect(atPage.some((rule) => /\bmargin\b/.test(rule))).toBe(true);
  });
});
