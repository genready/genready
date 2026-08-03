import { describe, it, expect } from 'vitest';
import { serializeState } from './serializeState';

describe('serializeState', () => {
  it('neutralizes a script-closing tag hidden in scraped content', () => {
    const out = serializeState({ title: '</script><script>alert(1)</script>' });
    expect(out).not.toContain('</script>');
    expect(out).toContain('\\u003c');
  });

  it('escapes line and paragraph separators that break JS string literals', () => {
    // U+2028 = LINE SEPARATOR, U+2029 = PARAGRAPH SEPARATOR
    const testString = { s: '  ' };
    const out = serializeState(testString);
    expect(out).toContain('\\u2028');
    expect(out).toContain('\\u2029');
    // Verify the literal characters are NOT in the output (they've been escaped)
    const lineSeparatorRegex = new RegExp('[  ]');
    expect(out).not.toMatch(lineSeparatorRegex);
  });

  it('round-trips ordinary data unchanged', () => {
    const state = { a: 1, b: 'two', c: [3, null], d: { e: true } };
    const decoded = JSON.parse(
      serializeState(state).replace(/\\u003c/g, '<').replace(/\\u003e/g, '>'),
    );
    expect(decoded).toEqual(state);
  });
});
