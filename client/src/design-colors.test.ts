import { describe, expect, it } from 'vitest';
import { linesWith } from './source-scan';

// Blue is the action, navy is the brand, green, amber and red are results. Purple has no
// meaning in this design, so nothing may use it. Only the hero of the home page keeps its tint.
const PURPLE =
  /\b(?:purple|violet|indigo|fuchsia)-\d{2,3}\b|#(?:7c3aed|8b5cf6|6d28d9|6366f1|4f46e5|a855f7|9333ea)\b/i;

// The main action is blue. A navy button of its own is a second kind of main button.
const NAVY_BUTTON = /\bbg-(?:slate|gray)-900\b[^'\"`]*\bhover:bg-(?:slate|gray)-\d00\b/;

// Tailwind 3 makes no CSS for an opacity on a color that is a variable. The names are the
// colors of tailwind.config.ts, with or without a second part such as -foreground.
const NO_CSS =
  /\b(?:bg|text|border|from|via|to|ring|ring-offset|outline|divide|fill|stroke|shadow|decoration|placeholder|caret|accent)-(?:background|foreground|brand|card|popover|primary|secondary|muted|accent|destructive|link|success|warning|border|input|ring|chart|sidebar)(?:-[a-z1-5]+)*\/(?:\d|\[)/;

// The blue of an action is bg-primary, and a button is ui/button.
const OWN_BLUE = /\bbg-blue-600\b/;

// A button that deletes is the destructive button.
const RED_BUTTON = /\bbg-red-600\b.*\bhover:bg-red-700\b/;

describe('the colors in the source', () => {
  it('has no purple outside the hero', () => {
    expect(linesWith(PURPLE, { allow: ['pages/home.tsx'] })).toEqual([]);
  });

  it('has no navy buttons', () => {
    expect(linesWith(NAVY_BUTTON)).toEqual([]);
  });

  it('has no opacity on a color of the design', () => {
    expect(linesWith(NO_CSS)).toEqual([]);
  });

  it('has no blue of its own outside the round button of a scan field', () => {
    expect(linesWith(OWN_BLUE, { allow: ['components/ui/button.tsx'] })).toEqual([]);
  });

  // The admin pages keep their look.
  it('has no red buttons of its own', () => {
    expect(linesWith(RED_BUTTON, { allow: ['pages/admin.tsx'] })).toEqual([]);
  });

  it('the pattern catches the forms it must catch', () => {
    expect(PURPLE.test('from-violet-400')).toBe(true);
    expect(PURPLE.test("color: '#6366f1'")).toBe(true);
    expect(PURPLE.test('bg-blue-600')).toBe(false);
  });

  it.each([
    'bg-primary/5',
    'hover:bg-destructive/90',
    'text-muted-foreground/50',
    'via-primary/10',
    'bg-popover/80',
    'bg-primary/[0.08]',
  ])('the pattern for an opacity catches %s', (name) => {
    expect(NO_CSS.test(name)).toBe(true);
  });

  it.each(['bg-primary', 'text-muted-foreground', 'bg-black/50', 'border-white/80', 'w-1/2'])(
    'the pattern for an opacity lets %s pass',
    (name) => {
      expect(NO_CSS.test(name)).toBe(false);
    },
  );

  it('the patterns for a blue and a red button catch only these', () => {
    expect(OWN_BLUE.test('px-4 bg-blue-600 text-white')).toBe(true);
    expect(OWN_BLUE.test('border-blue-600 bg-blue-50')).toBe(false);
    expect(RED_BUTTON.test('bg-red-600 text-white hover:bg-red-700')).toBe(true);
    expect(RED_BUTTON.test('text-red-600 hover:text-red-700')).toBe(false);
  });
});
