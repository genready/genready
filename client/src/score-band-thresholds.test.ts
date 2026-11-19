import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

// The 0-100 readiness score has one scale: shared/scoreBands.ts. A component
// that compares a score with 85 or 50 itself drifts from that scale (the
// dashboard badge used 70/40, so a 72 was green there and "Fair" on the
// report). It also skips the rounding, so 84.6 showed "85" in amber.
// Call scoreBand() or getScoreColor() instead.
//
// 70 is in the list because the old dashboard scale used it. Other metrics
// with their own 0-10 or tone scales use other numbers and do not match.
const OWN_THRESHOLD = /\b\w*(?:score|Score|latest)\s*>=\s*(?:85|50|70)\b/;

const root = join(__dirname);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    if (!/\.tsx?$/.test(name) || /\.test\.tsx?$/.test(name)) return [];
    return [path];
  });
}

describe('readiness score thresholds', () => {
  it('no client file compares a score with its own 85, 50 or 70 threshold', () => {
    const offenders = sourceFiles(root).flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .map((line, i) => ({ line, i }))
        .filter(({ line }) => OWN_THRESHOLD.test(line))
        .map(({ line, i }) => `${relative(root, file)}:${i + 1}: ${line.trim()}`),
    );
    expect(offenders).toEqual([]);
  });

  it('the pattern catches the forms it must catch', () => {
    expect(OWN_THRESHOLD.test('if (score >= 85) return')).toBe(true);
    expect(OWN_THRESHOLD.test('latest >= 50 ?')).toBe(true);
    expect(OWN_THRESHOLD.test('overallScore >= 70')).toBe(true);
    expect(OWN_THRESHOLD.test('headingScore >= 8')).toBe(false);
    expect(OWN_THRESHOLD.test('score >= 500')).toBe(false);
  });
});
