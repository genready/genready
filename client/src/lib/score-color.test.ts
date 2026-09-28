import { describe, it, expect } from 'vitest';
import colors from 'tailwindcss/colors';
import { getScoreColor } from './score-color';
import { getReadinessDescription } from '@shared/scoring';

/**
 * The score badges put small text on a pale tint of the same hue, which is
 * exactly where a -600 shade drops under WCAG AA (axe flagged "Fair" in
 * amber-600 at 3.2:1). Check the real Tailwind colours for every bucket.
 */

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function tailwindHex(token: string): string {
  const [hue, shade] = token.split('-');
  return (colors as unknown as Record<string, Record<string, string>>)[hue][shade];
}

describe('getScoreColor', () => {
  it.each([95, 70, 20])('keeps score %i readable (WCAG AA, 4.5:1)', (score) => {
    const classes = getScoreColor(score).split(' ');
    const text = classes.find((c) => c.startsWith('text-'))!.slice('text-'.length);
    const bg = classes.find((c) => c.startsWith('bg-'))!.slice('bg-'.length);
    expect(contrast(tailwindHex(text), tailwindHex(bg))).toBeGreaterThanOrEqual(4.5);
  });
});

describe('getReadinessDescription', () => {
  // Pass / Fair / Poor / Fail labels render as coloured text on white report
  // cards. axe flagged "Fair" in amber-600 at 3.18:1 on production.
  it.each([90, 70, 50, 20])('keeps the label for score %i readable on white', (score) => {
    const token = getReadinessDescription(score).color.slice('text-'.length);
    expect(contrast(tailwindHex(token), '#ffffff')).toBeGreaterThanOrEqual(4.5);
  });
});
