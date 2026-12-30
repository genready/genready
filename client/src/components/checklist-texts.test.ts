import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';

const SRC = path.resolve(import.meta.dirname, '..');

// The fix checklist of a web report is open to everyone (entitlementService.ts).
it('no text says that the fixes need an account', () => {
  const wrong =
    /fixes needs? a free account|account (adds|gives you|to get) the (fix checklist|fixes)/i;
  const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter(
    (file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file),
  );
  expect(files.length).toBeGreaterThan(100);
  expect(files.filter((file) => wrong.test(readFileSync(path.join(SRC, file), 'utf8')))).toEqual(
    [],
  );
});
