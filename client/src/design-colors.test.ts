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

  it('the pattern catches the forms it must catch', () => {
    expect(PURPLE.test('from-violet-400')).toBe(true);
    expect(PURPLE.test("color: '#6366f1'")).toBe(true);
    expect(PURPLE.test('bg-blue-600')).toBe(false);
  });
});
