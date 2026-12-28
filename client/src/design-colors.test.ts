import { describe, expect, it } from 'vitest';
import { linesWith } from './source-scan';

// Blue is the action, navy is the brand, green, amber and red are results. Purple has no
// meaning in this design, so nothing may use it. Only the hero of the home page keeps its tint.
const PURPLE =
  /\b(?:purple|violet|indigo|fuchsia)-\d{2,3}\b|#(?:7c3aed|8b5cf6|6d28d9|6366f1|4f46e5|a855f7|9333ea)\b/i;

describe('the colors in the source', () => {
  it('has no purple outside the hero', () => {
    expect(linesWith(PURPLE, { allow: ['pages/home.tsx'] })).toEqual([]);
  });

  // The main action is blue. A navy button of its own is a second kind of main button.
  it('has no navy buttons', () => {
    const NAVY_BUTTON = /\bbg-(?:slate|gray)-900\b[^'\"`]*\bhover:bg-(?:slate|gray)-\d00\b/;
    expect(linesWith(NAVY_BUTTON)).toEqual([]);
  });

  // Tailwind 3 makes no CSS for an opacity on a color that is a variable.
  it('has no opacity on a color of the design', () => {
    const NO_CSS =
      /\b(?:bg|text|border|from|to|ring)-(?:primary|secondary|destructive|accent|muted|brand|link|success|warning|foreground|background|card|input)\/\d+/;
    expect(linesWith(NO_CSS)).toEqual([]);
  });

  // The blue of an action is bg-primary, and a button is ui/button.
  it('has no blue of its own outside the round button of a scan field', () => {
    expect(linesWith(/\bbg-blue-600\b/, { allow: ['components/ui/button.tsx'] })).toEqual([]);
  });

  // A button that deletes is the destructive button. The admin pages keep their look.
  it('has no red buttons of its own', () => {
    const RED_BUTTON = /\bbg-red-600\b.*\bhover:bg-red-700\b/;
    expect(linesWith(RED_BUTTON, { allow: ['pages/admin.tsx'] })).toEqual([]);
  });

  it('the pattern catches the forms it must catch', () => {
    expect(PURPLE.test('from-violet-400')).toBe(true);
    expect(PURPLE.test("color: '#6366f1'")).toBe(true);
    expect(PURPLE.test('bg-blue-600')).toBe(false);
  });
});
