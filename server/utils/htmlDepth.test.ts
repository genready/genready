import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { deepNestingIndex, loadHtml, MAX_HTML_DEPTH } from './htmlDepth';

// Security audit run-3 follow-up: the HTML parser behind cheerio.load and
// JSDOM is quadratic in nesting depth (20,000 nested divs took 1.7 s, and a
// 5 MB page allows about a million). Real pages nest fewer than 100 levels.
const deep = (n: number, open = '<div>', close = '') => (open + close).repeat(n);

describe('deepNestingIndex', () => {
  it.each([
    [
      'a normal page',
      '<html><head><title>t</title></head><body><main><p>a<p>b</main></body></html>',
    ],
    ['many closed siblings', deep(50_000, '<div>', '</div>')],
    ['a long list with no closing tags', `<ul>${deep(5_000, '<li>x')}</ul>`],
    ['an svg with many self-closed paths', `<svg>${deep(5_000, '<path d="M0"/>')}</svg>`],
    ['void elements', deep(5_000, '<br><img src=x><input>')],
    ['tags inside a script', `<script>${deep(5_000, '<div>')}</script><p>x</p>`],
    ['tags inside a comment', `<!--${deep(5_000, '<div>')}--><p>x</p>`],
    ['exactly the limit', deep(MAX_HTML_DEPTH)],
  ])('accepts %s', (_name, html) => {
    expect(deepNestingIndex(html)).toBe(-1);
  });

  it.each([
    ['nested divs', deep(MAX_HTML_DEPTH + 1)],
    ['self-closed divs (the parser opens them)', deep(MAX_HTML_DEPTH + 1, '<div/>')],
    ['stray end tags the parser ignores', deep(MAX_HTML_DEPTH + 1, '<div>', '</x>')],
    ['an end tag that cannot close past a div', deep(600, '<span><div>', '</span>')],
    ['upper-case tags', deep(MAX_HTML_DEPTH + 1, '<DIV>')],
    ['divs after an abrupt comment', `<!-->${deep(MAX_HTML_DEPTH + 1)}-->`],
    ['divs after a --!> comment end', `<!-- x --!>${deep(MAX_HTML_DEPTH + 1)}-->`],
    ["a quoted '>' in attributes", deep(MAX_HTML_DEPTH + 1, '<div title=">">')],
    ['svg groups with an unquoted "/" value', `<svg>${deep(MAX_HTML_DEPTH + 1, '<g x=/>')}`],
    ['divs that break out of svg', `<svg>${deep(MAX_HTML_DEPTH + 1, '<div/>')}`],
  ])('finds %s', (_name, html) => {
    expect(deepNestingIndex(html)).toBeGreaterThan(-1);
  });

  it('is linear on a 5 MB page', () => {
    const html = deep(500_000, '<b>', '</b>');
    const start = performance.now();
    deepNestingIndex(html);
    expect(performance.now() - start).toBeLessThan(500);
  });
});

describe('loadHtml', () => {
  it('parses a deeply nested page in bounded time, up to the cut', () => {
    const html = `<p id="first">x</p>${deep(20_000)}<p id="last">y</p>`;
    const start = performance.now();
    const $ = loadHtml(html);
    expect(performance.now() - start).toBeLessThan(500);
    expect($('#first').text()).toBe('x');
    expect($('#last')).toHaveLength(0);
  });

  it('parses a normal page unchanged', () => {
    expect(loadHtml('<h1>Hi</h1><p>there</p>')('p').text()).toBe('there');
  });
});

describe('scanned HTML parsing', () => {
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return ['tests', 'ssr'].includes(name) ? [] : files(path);
      return path.endsWith('.ts') && !path.endsWith('.test.ts') ? [path] : [];
    });

  it('goes through loadHtml, not cheerio.load or new JSDOM', () => {
    const offenders = files(join(__dirname, '..')).filter(
      (path) =>
        !path.endsWith('htmlDepth.ts') &&
        /cheerio\.load\(|new JSDOM\((?!cutDeepHtml)/.test(readFileSync(path, 'utf8')),
    );
    expect(offenders).toEqual([]);
  });
});
