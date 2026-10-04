import { describe, it, expect } from 'vitest';
import { lintSte } from './steLint';

describe('lintSte', () => {
  it('accepts short STE sentences', () => {
    expect(
      lintSte('Your server sent HTML. It did not send a markdown version of this page.'),
    ).toEqual([]);
  });

  it('flags a sentence over the word limit', () => {
    const long = Array.from({ length: 26 }, () => 'word').join(' ') + '.';
    expect(lintSte(long)[0]).toMatch(/26 words/);
  });

  it('uses a stricter limit when asked', () => {
    const s = Array.from({ length: 21 }, () => 'word').join(' ') + '.';
    expect(lintSte(s)).toEqual([]);
    expect(lintSte(s, { maxWords: 20 })).toHaveLength(1);
  });

  it('counts a code span as one word', () => {
    const s = 'Set the header to `text/markdown, text/html;q=0.9, */*;q=0.8` now.';
    expect(lintSte(s, { maxWords: 6 })).toEqual([]);
  });

  it('flags more than 6 sentences', () => {
    expect(lintSte('A b. C d. E f. G h. I j. K l. M n.')[0]).toMatch(/7 sentences/);
  });

  it('flags banned words as whole words, any case', () => {
    expect(lintSte('Simply add it.')[0]).toMatch(/simply/);
    expect(lintSte('Adjust it.')).toEqual([]);
  });

  it('flags glossary synonyms', () => {
    expect(lintSte('Open the MD file.')[0]).toMatch(/md file/);
  });

  it('allows Markdown for Agents only next to Cloudflare', () => {
    expect(lintSte('Turn on Markdown for Agents.')[0]).toMatch(/Cloudflare/);
    expect(lintSte('On Cloudflare, turn on Markdown for Agents.')).toEqual([]);
  });
});
