import { describe, it, expect } from 'vitest';
import { capWhitespaceRuns, countWords, TextBudget, textUpTo, textWithout } from './boundedText';
import { loadHtml } from './htmlDepth';

const PAGES = [
  '<ul><li>one two<ul><li>three</li> <li>four</li></ul></li></ul>five<table><tr><td>a</td><td>b c</td></tr></table>',
  '<ul>  </ul><ol>x</ol><table></table><ul>y <!-- no --><li>z</ul>',
  '<div>a<script>b c</script><template>d e</template><ul>f<svg><title>g h</title></svg></ul></div>',
  '<ol><li>a<li>b&nbsp;c<ol><li><ol><li>d</ol> e</ol></ol><table><tr><td><ul><li>q w</ul></table>',
];

describe('textUpTo', () => {
  it.each(PAGES)('gives the start of text(): %s', (html) => {
    const $ = loadHtml(html);
    for (const el of $('*').toArray())
      for (const max of [0, 3, 1_000]) expect(textUpTo(el, max)).toBe($(el).text().slice(0, max));
    expect(textUpTo($('ul, ol').toArray(), 1_000)).toBe($('ul, ol').text());
  });
});

describe('textWithout', () => {
  it.each(PAGES)('gives text() after remove() on a copy: %s', (html) => {
    const names = ['nav', 'li', 'script', 'b', 'template'];
    const $ = loadHtml(html);
    const before = $.html();
    for (const selector of ['body', 'ul', 'nav', 'li']) {
      const copy = $(selector).first().clone();
      copy.find(names.join(', ')).remove();
      expect(textWithout($(selector).first().toArray(), names)).toBe(copy.text());
    }
    expect($.html()).toBe(before);
  });
});

describe('countWords', () => {
  it.each(PAGES)('counts the words of text(): %s', (html) => {
    const $ = loadHtml(html);
    for (const selector of ['ul, ol, table', 'li', '*', 'table', 'h1']) {
      const words = $(selector).text().split(/\s+/).filter(Boolean).length;
      expect(countWords($(selector).toArray())).toBe(words);
    }
  });
});

describe('TextBudget', () => {
  it('reads up to the limit of one element and of all elements', () => {
    const $ = loadHtml('<p>abcdef</p><p>ghijkl</p><p>mnopqr</p>');
    const budget = new TextBudget(9);
    const read = $('p')
      .toArray()
      .map((p) => budget.read(p, 5));
    expect(read).toEqual(['abcde', 'ghij', '']);
    expect(budget.isSpent).toBe(true);
  });
});

describe('capWhitespaceRuns', () => {
  it('cuts only a very long run', () => {
    const spaces = (n: number) => ' '.repeat(n);
    const usual = `a${spaces(9_000)}b${spaces(900)}c`;
    expect(capWhitespaceRuns(usual)).toBe(usual);
    expect(capWhitespaceRuns(`a${spaces(50_000)}b \n c`)).toBe(`a${spaces(100)}b \n c`);
  });
});
