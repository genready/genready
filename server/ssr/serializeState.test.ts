import { describe, it, expect } from 'vitest';
import { serializeState } from './serializeState';

describe('serializeState', () => {
  it('neutralizes a script-closing tag hidden in scraped content', () => {
    const out = serializeState({ title: '</script><script>alert(1)</script>' });
    expect(out).not.toContain('</script>');
    expect(out).toContain('\\u003c');
  });

  it('escapes > independently from < in HTML contexts', () => {
    const out = serializeState({ data: '<div class="test">content</div>' });
    expect(out).toContain('\\u003c');
    expect(out).toContain('\\u003e');
    expect(out).not.toContain('<div');
    expect(out).not.toContain('</div>');
  });

  it('escapes all occurrences of line and paragraph separators', () => {
    // Multiple occurrences of U+2028 and U+2029 (e.g., paragraph breaks in scraped content)
    const ls = ' ';
    const ps = ' ';
    const testString = { content: ls + ps + ls + ps };
    const out = serializeState(testString);
    // Count occurrences
    const u2028Count = (out.match(/\\u2028/g) || []).length;
    const u2029Count = (out.match(/\\u2029/g) || []).length;
    expect(u2028Count).toBe(2);
    expect(u2029Count).toBe(2);
    // Verify the literal characters are NOT in the output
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
