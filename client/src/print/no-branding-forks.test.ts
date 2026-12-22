import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

const PRINT_DIRS = [
  join(process.cwd(), 'client/src/print'),
  join(process.cwd(), 'client/src/ee/print'),
];

describe('print layer has no branding forks', () => {
  it('never branches on the branding variant outside branding-context.tsx', () => {
    const offenders = PRINT_DIRS.flatMap(walk)
      .filter((f) => /\.tsx?$/.test(f) && !f.endsWith('branding-context.tsx'))
      .filter((f) => !f.includes('.test.'))
      .filter((f) => /whiteLabel|variant\s*[=!]==/.test(readFileSync(f, 'utf8')));

    expect(offenders).toEqual([]);
  });

  it('catches an inverted variant check, not just the positive form', () => {
    const pattern = /whiteLabel|variant\s*[=!]==/;
    expect(pattern.test("if (branding.variant !== 'whitelabel') {")).toBe(true);
    expect(pattern.test("if (branding.variant === 'whitelabel') {")).toBe(true);
  });
});
