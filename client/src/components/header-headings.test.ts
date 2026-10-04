import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

// The site header renders on every public page. Its "Gen Ready" wordmark was
// an <h1>, so every page shipped two h1s, and GenReady's own analyzer read the
// blog post's "page title" as "Gen Ready" (launch QA PRO-02, 2026-10-03).
describe('site header', () => {
  it('does not use a heading element for the wordmark', () => {
    const source = readFileSync(join(__dirname, 'header.tsx'), 'utf8');
    expect(source).not.toMatch(/<h1[\s>]/);
  });
});
