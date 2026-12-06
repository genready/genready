import { describe, it, expect } from 'vitest';
import { stripBlocks, markupText, firstElementBody } from './htmlStrip';
import { detectPageErrors } from './errorDetection';
import { rawWordCount } from './renderCompleteness';
import { detectFramework, looksLikeJsShell } from './jsVisibilityGap';
import { measureVisibleText } from './visibleTextGap';

// A scanned page is attacker-controlled. Each of these inputs made a regex
// quadratic (security audit run-3): '<' with no '>', unclosed '<script', and
// '<h1' or '<title' with no closing tag. 200k repeats took seconds to minutes
// on the single shared event loop. Linear code finishes in a few ms.
// The budget leaves room for a slow CI runner with coverage on: one case took
// 670 ms there (run 47586349015). The quadratic case it guards takes seconds.
const BUDGET_MS = 1500;
const N = 200_000;
const hostile = [
  '<'.repeat(N),
  '<script'.repeat(N / 4),
  '<style'.repeat(N / 4),
  '<h1'.repeat(N / 2),
  '<h1>'.repeat(N / 4),
  '<title'.repeat(N / 4),
  '<title>'.repeat(N / 4),
  '<body'.repeat(N / 4),
  '<noscript'.repeat(N / 4),
  '<b'.repeat(N / 2),
  '<body>'.repeat(N),
  '<noscript>'.repeat(N / 2),
  '<a x="'.repeat(N / 3),
  `<a x="${'<b'.repeat(N / 2)}`,
];

const timed = (fn: () => unknown): number => {
  const start = performance.now();
  fn();
  return performance.now() - start;
};

describe('HTML text helpers are linear on hostile pages', () => {
  it.each(hostile.map((h) => [h.slice(0, 8), h]))('%s...', (_label, html) => {
    const fns = [
      () => markupText(html),
      () => stripBlocks(html, 'script'),
      () => firstElementBody(html, 'h1'),
      () => firstElementBody(html, 'title'),
      () => rawWordCount(html),
      () => detectPageErrors(200, html, 10, 100, { requestedUrl: 'https://a.test/' }),
      () => detectFramework(html),
      () => looksLikeJsShell(html, 0),
      () => measureVisibleText({ visibleText: 'hello world', staticHtml: html }),
    ];
    for (const fn of fns) expect(timed(fn)).toBeLessThan(BUDGET_MS);
  });
});

describe('stripBlocks', () => {
  it('removes script blocks of any case, with attributes', () => {
    expect(stripBlocks('a<script src="x">1</script>b<SCRIPT>2</SCRIPT>c', 'script')).toBe('abc');
  });

  it('keeps the rest when a block is not closed, like the regex did', () => {
    expect(stripBlocks('a<script>b</script>c<script>d', 'script')).toBe('ac<script>d');
  });

  it('puts the replacement where a block was', () => {
    expect(stripBlocks('a<style>x</style>b', 'style', ' ')).toBe('a b');
  });

  it('keeps indexes aligned when a non-ASCII letter changes length on lower-casing', () => {
    expect(stripBlocks('İ<script>x</script>ok', 'script')).toBe('İok');
  });
});

describe('markupText', () => {
  it('gives the same text as the old regex chain on normal markup', () => {
    const html =
      '<html><head><title>T</title><style>p{}</style></head><body><h1 class="x">Hi <b>there</b></h1><script>var a = "<p>";</script><p>One  two</p></body></html>';
    const old = html
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    expect(markupText(html)).toBe(old);
  });
});

describe('tags with quoted values', () => {
  it("removes a tag whose quoted value holds '<' (Alpine, Vue, inline handlers)", () => {
    expect(markupText('<div x-show="n < 5" onclick=\'a<b\'>Hello</div>')).toBe('Hello');
  });

  it("keeps a stray '<' in text, and the words after it", () => {
    expect(markupText("<p>x < y's value</p><p>next</p>")).toBe("x < y's value next");
  });
});

describe('firstElementBody', () => {
  it('reads the first element through nested markup', () => {
    expect(firstElementBody('<h1 id="a"><span>404</span> Not Found</h1><h1>b</h1>', 'h1')).toBe(
      '<span>404</span> Not Found',
    );
  });

  it('is case-insensitive and null when there is no closed element', () => {
    expect(firstElementBody('<TITLE>Hi</TITLE>', 'title')).toBe('Hi');
    expect(firstElementBody('<h1>open', 'h1')).toBeNull();
  });
});
