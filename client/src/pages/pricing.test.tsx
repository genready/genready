import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

// The pricing page is server-rendered and large; assert on its source so the
// copy that sells fix files can't silently disappear.
const source = readFileSync(new URL('./pricing.tsx', import.meta.url), 'utf8');

describe('pricing copy for fix files', () => {
  it('lists fix files as a Pro feature', () => {
    expect(source).toContain('Ready-to-commit robots.txt, llms.txt and JSON-LD');
  });

  it('answers "What are fix files?"', () => {
    expect(source).toContain("q: 'What are fix files?'");
  });
});
