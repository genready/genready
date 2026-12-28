import { describe, it, expect, vi } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import * as cheerio from 'cheerio';
import type { AnyNode } from 'domhandler';
import { Tokenizer } from 'parse5';
import { expectLinearGrowth, many } from '../tests/helpers/growth';
import { loadHtml, MAX_HTML_DEPTH, parseBounded } from './htmlDepth';

// Some tests here compare run times and repeat each run. A slow machine needs more than the usual 10 s.
vi.setConfig({ testTimeout: 60_000 });

// Security audit run-3 follow-up: the HTML parser behind cheerio.load and
// JSDOM is quadratic in nesting depth (20,000 nested divs took 1.7 s, and a
// 5 MB page allows about a million). Real pages nest fewer than 100 levels.
const deep = (n: number, open = '<div>', close = '') => (open + close).repeat(n);

/** Element depth of a parsed tree, html and body included (template content too). */
function treeDepth(root: AnyNode): number {
  let max = 0;
  const stack: [AnyNode, number][] = [[root, 0]];
  while (stack.length) {
    const [node, depth] = stack.pop()!;
    max = Math.max(max, depth);
    if ('children' in node)
      for (const child of node.children)
        stack.push([child, child.type === 'tag' ? depth + 1 : depth]);
  }
  return max;
}
const timed = (fn: () => unknown) => {
  const start = performance.now();
  fn();
  return performance.now() - start;
};

describe('parseBounded', () => {
  // A browser can make a page with half of a character pair.
  it.each([
    ['a first half', '\ud83d'],
    ['a second half', '\ude00'],
    ['two second halves', '\ude00\ude00'],
  ])('reads %s as the replacement character', (_name, half) => {
    const html = `<p title="${half}">a${half}</p>`;
    const good = html.replaceAll(/[\ud83d\ude00]/g, '\ufffd');
    expect(loadHtml(html).html()).toBe(loadHtml(good).html());
    expect(loadHtml(html, null, false).html()).toBe(loadHtml(good, null, false).html());
  });

  it('keeps a whole pair, also between two chunks of the parser', () => {
    const html = `${'x'.repeat(16_383)}\u{1F600}<p>y</p>`;
    expect(loadHtml(html)('body').html()).toBe(html);
  });

  it.each([
    [
      'a normal page',
      '<html><head><title>t</title></head><body><main><p>a<p>b</main></body></html>',
    ],
    ['many closed siblings', deep(50_000, '<div>', '</div>')],
    ['a long list with no closing tags', `<ul>${deep(5_000, '<li>x')}</ul>`],
    ['an svg with many self-closed paths', `<svg>${deep(5_000, '<path d="M0"/>')}</svg>`],
    ['tags inside a script', `<script>${deep(5_000, '<div>')}</script><p>x</p>`],
    ['tags inside a comment', `<!--${deep(5_000, '<div>')}--><p>x</p>`],
    // The parser closes the earlier one of these, so they do not nest.
    ['XHTML anchors', many(1_500, (i) => `<a name="s${i}"/><p>text ${i}</p>`)],
    ['unclosed anchors', many(1_500, (i) => `<a name="s${i}">x`)],
    ['unclosed buttons', deep(1_500, '<button>')],
    ['unclosed headings', deep(1_500, '<h2>')],
    ['unclosed forms', deep(1_500, '<form>')],
    ['exactly the limit (html and body count)', deep(MAX_HTML_DEPTH - 2)],
  ])('reads %s to the end', (_name, html) => {
    expect(parseBounded(html).cut).toBeNull();
  });

  it.each([
    ['nested divs', deep(MAX_HTML_DEPTH)],
    ['self-closed divs (the parser opens them)', deep(1_500, '<div/>')],
    ['stray end tags the parser ignores', deep(1_500, '<div>', '</x>')],
    ['table cells inside svg', `<svg>${deep(1_500, '<td>')}`],
    ['void tags inside svg', `<svg>${deep(1_500, '<input>')}`],
    ['self-closed sections in foreignObject', `<svg><foreignObject>${deep(1_500, '<section/>')}`],
    ['self-closed sections in svg title', `<svg><title>${deep(1_500, '<section/>')}`],
    ['formatting tags the parser reopens', `${many(1_500, (i) => `<div><i a=${i}></div>`)}x`],
    ['nested list items', deep(1_500, '<ul><li>')],
    ['nested tables', deep(1_500, '<table><tr><td>')],
  ])('stops before the depth limit on %s', (_name, html) => {
    const { document, cut } = parseBounded(html);
    expect(cut).not.toBeNull(); // the reopened <i> tags hit the element cap first
    expect(treeDepth(document)).toBeLessThanOrEqual(MAX_HTML_DEPTH);
  });

  it('stops when one formatting tag would reopen too many elements', () => {
    // An <object> starts a new list of formatting elements, so the depth
    // never passes the limit, but each <i> reopens all earlier ones.
    const block = `<object>${many(900, (i) => `<div><i a=${i}></div>`)}x</object>`;
    const html = block.repeat(250);
    let cut: string | null = null;
    // A tenth of the real cap keeps the test fast on slow CI runners. Without
    // the cap this page takes minutes, or runs out of memory.
    expect(timed(() => ({ cut } = parseBounded(html, { maxSize: 60_000 })))).toBeLessThan(5_000);
    expect(cut).toBe('work');
  });

  it('stops when the parser work gets too large', () => {
    const html = deep(990, '<span>') + deep(1_200_000, '</x>');
    let cut: string | null = null;
    // A tenth of the real cap (0.85 s on the host, 6 s on a CI runner). Without
    // the cap this page takes about 6 s on the host.
    expect(timed(() => ({ cut } = parseBounded(html, { maxWork: 60_000_000 })))).toBeLessThan(
      5_000,
    );
    expect(cut).toBe('work');
  });

  it('never builds a tree deeper than the limit on random tag soup', () => {
    // Seeded so a failure repeats. Depth limit 60 keeps the real parse fast.
    const tags = (
      '<div>|</div>|<p>|</p>|<span>|<a>|</a>|<a href=1>|<b>|</b>|<b x=1>|<i y=2>|</i>|<font color=red>|' +
      '<nobr>|</nobr>|<ul>|<li>|</li>|<dl>|<dd>|<table>|</table>|<tr>|<td>|</td>|<th>|<tbody>|<caption>|' +
      '<colgroup>|<col>|<svg>|</svg>|<math>|<mi>|<mtext>|<foreignObject>|<title>|<desc>|<g>|<g/>|<div/>|' +
      '<section/>|<button>|</button>|<form>|</form>|<h2>|</h2>|<select>|</select>|<option>|<template>|' +
      '</template>|<object>|</object>|<marquee>|<ruby>|<rt>|<pre>|<br>|</br>|<img>|<input>|<body>|' +
      '<frameset>|<iframe>x</iframe>|<noscript>|<annotation-xml encoding="text/html">|<mglyph>|<address>|x'
    ).split('|');
    let seed = 7;
    const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    const max = 60;
    for (let run = 0; run < 400; run++) {
      const vocab = Array.from(
        { length: 1 + Math.floor(random() * 25) },
        () => tags[Math.floor(random() * tags.length)],
      );
      const html = Array.from(
        { length: 400 },
        () => vocab[Math.floor(random() * vocab.length)],
      ).join('');
      const { document, cut } = parseBounded(html, { maxDepth: max });
      expect(treeDepth(document), html).toBeLessThanOrEqual(max);
      if (cut === null) expect(cheerio.load(document).html(), html).toBe(cheerio.load(html).html());
      else
        expect(
          treeDepth(cheerio.load(cheerio.load(document).html()).root()[0]),
          html,
        ).toBeLessThanOrEqual(max + 2);
    }
  });
});

describe('wide pages stay fast', () => {
  const wide: [string, (n: number) => string][] = [
    ['many attributes', (n) => `<p ${many(n, (i) => ` a${i}=1`)}>x</p>`],
    ['a wide element in a misnested tag', (n) => `<b><div>${deep(n, '<i></i>')}</b></div>`],
    ['tags that a table moves out', (n) => `<table>${deep(n, '<i></i>')}</table>`],
    ['text that a table moves out', (n) => `<table>${deep(n, 'x<tr>')}</table>`],
  ];
  it.each(wide)('%s', (_name, page) =>
    expectLinearGrowth(page, (html) => parseBounded(html), 16_000),
  );
  it.each(wide)('%s: the same tree as cheerio.load', (_name, page) => {
    const html = page(300);
    expect(loadHtml(html).html()).toBe(cheerio.load(html).html());
  });

  const realWrite = Tokenizer.prototype.write;
  // For dropReadText.
  const long: [string, (n: number) => string][] = [
    ['a long text', (n) => `<p>${deep(n, '&amp;')}</p>`],
    ['a long text with signs', (n) => `<p>${deep(n, '&&x;&#')}</p>`],
    ['a long attribute', (n) => `<p title="${deep(n, '&quot;a')}">x</p>`],
    ['a long comment', (n) => `<!--${deep(n, 'a-&amp;')}--><p>x</p>`],
    ['a long script', (n) => `<script>${deep(n, 'a&amp;<b')}</script><p>x</p>`],
  ];
  it.each(long)('%s: the parser drops what it has read', (_name, page) => {
    const held: number[] = [];
    const write = vi.spyOn(Tokenizer.prototype, 'write').mockImplementation(function (
      this: Tokenizer,
      ...args
    ) {
      held.push(this.preprocessor.html.length);
      return realWrite.apply(this, args);
    });
    expect(parseBounded(page(200_000)).cut).toBeNull();
    write.mockRestore();
    expect(Math.max(...held)).toBeLessThan(100_000);
  });
  it.each(long)('%s: the same tree as cheerio.load', (_name, page) => {
    for (const shift of ['', 'a', 'ab', 'abc', 'abcd', '\u{1F600}']) {
      const html = shift + page(60_000);
      expect(loadHtml(html).html() === cheerio.load(html).html()).toBe(true);
    }
  });

  it('a wide fragment', () =>
    expectLinearGrowth(
      (n) => deep(n, '<i></i>'),
      (html) => loadHtml(html, null, false),
      16_000,
    ));

  it('keeps the first of two attributes with one name', () => {
    const html = `<p ${many(200, (i) => ` a${i % 120}=${i}`)}>x</p>`;
    const { attribs } = loadHtml(html)('p')[0];
    expect(attribs).toEqual(cheerio.load(html)('p')[0].attribs);
    expect(Object.keys(attribs)).toHaveLength(120);
    expect(attribs.a79).toBe('79');
  });

  it('stops when reopened tags copy too many attributes', () => {
    const html = `<p><b ${many(100, (i) => ` a${i}`)}></p>${deep(100, '<p>x</p>')}`;
    expect(parseBounded(html).cut).toBeNull();
    expect(parseBounded(html, { maxSize: 5_000 }).cut).toBe('work');
  });
});

describe('the size of a tree', () => {
  const sizeOf = (html: string) => parseBounded(html).size;

  // About the memory that each part takes in a scan.
  it.each([
    ['<p>', 5],
    ['<p>a&amp;b c', 6.5],
    ['<p>a<!-- b -->', 7.4],
    ['<script>a</script>', 6.1],
    [`<style>${'x'.repeat(100)}</style>`, 16],
    [`<svg><![CDATA[${'x'.repeat(100)}]]></svg>`, 16],
    [`<table>${'x'.repeat(100)}`, 16],
    [`<!--${'x'.repeat(100)}-->`, 11],
    ['<p abcde=fghij>', 7],
    [`<p title="${'x'.repeat(95)}">`, 16],
  ])('counts elements, texts, comments and attributes: %s', (html, size) => {
    expect(sizeOf(html) - sizeOf('')).toBeCloseTo(size);
  });

  it('counts what the parser makes, not what the source has', () => {
    const html = `<p>${many(100, (i) => `<b a=${i}>`)}</p>${deep(100, '<p>x</p>')}`;
    expect(sizeOf(html)).toBeGreaterThan(20_000);
  });

  it.each([
    ['texts and comments', deep(250, 'a<!---->')],
    ['elements', deep(100, '<p>')],
    ['attributes', deep(1, `<p ${many(400, (i) => ` a${i}`)}>x</p>`) + '<p>b</p>'],
    ['attribute text', deep(5, `<p title="${'x'.repeat(1_000)}">`)],
    ['the length of a text', deep(5, `<p>${'x '.repeat(1_000)}</p>`)],
    ['the length of a comment', `<p>a${deep(5, `<!--${'x'.repeat(1_000)}-->`)}`],
    ['a little of each', deep(20, `<p title="${'x'.repeat(100)}">a<!----><i b c>`)],
  ])('has one limit for all parts: %s', (_, html) => {
    const { size, cut } = parseBounded(html);
    expect(cut).toBeNull();
    expect(parseBounded(html, { maxSize: Math.ceil(size) }).cut).toBeNull();
    const stopped = parseBounded(html, { maxSize: Math.floor(size * 0.9) });
    expect(stopped.cut).toBe('work');
    expect(cheerio.load(stopped.document)('html').contents().length).toBeGreaterThan(0);
  });
});

describe('loadHtml', () => {
  it('parses a deeply nested page in bounded time, up to the cut', () => {
    const html = `<p id="first">x</p>${deep(20_000)}<p id="last">y</p>`;
    let $!: cheerio.CheerioAPI;
    expect(timed(() => ($ = loadHtml(html)))).toBeLessThan(500);
    expect($('#first').text()).toBe('x');
    expect($('#last')).toHaveLength(0);
  });

  it('parses a normal page as cheerio.load does', () => {
    const html = '<!doctype html><title>T</title><h1>Hi</h1><p>there<template><b>x</b></template>';
    expect(loadHtml(html).html()).toBe(cheerio.load(html).html());
    expect(loadHtml('<p>a</p><p>b</p>', null, false)('p')).toHaveLength(2);
  });

  it('loads a fragment of hostile markup in bounded time', () => {
    const html = `${many(20_000, (i) => `<div><i a=${i}></div>`)}x`;
    let $!: cheerio.CheerioAPI;
    expect(timed(() => ($ = loadHtml(html, null, false)))).toBeLessThan(5_000); // before the fix: minutes, or out of memory
    expect($.root().text()).toBe(''); // cut before the text
    expect(loadHtml('  a &amp; b', null, false).root().text()).toBe('  a & b');
  });
});

describe('the memory of a parsed page', () => {
  it('is near the length of its text and attributes', () => {
    setFlagsFromString('--expose-gc');
    const collect = runInNewContext('gc') as () => void;
    const heap = () => {
      collect();
      return process.memoryUsage().heapUsed;
    };
    const html = `<p title="${'x'.repeat(1_000_000)}">${'y'.repeat(1_000_000)}</p>`;
    const before = heap();
    const $ = loadHtml(html);
    expect(heap() - before).toBeLessThan(20_000_000); // 64 MB with one object for each character
    expect($('p').attr('title')).toHaveLength(1_000_000);
  });
});

describe('attributes of a second <html> or <body> tag', () => {
  it('go to the first one', () => {
    const $ = loadHtml('<p>a</p><html lang="en"><body class="b">');
    expect([$('html').attr('lang'), $('body').attr('class')]).toEqual(['en', 'b']);
    $('p').attr('id', 'c');
    expect($('body').html()).toBe('<p id="c">a</p>');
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
        (/cheerio\.load\(/.test(readFileSync(path, 'utf8')) ||
          // JSDOM has no limits: the caller must check the cut of parseBounded first.
          // In pageSteps.ts that is the caller of readArticle.
          (/new JSDOM\(|readArticle/.test(readFileSync(path, 'utf8')) &&
            !path.endsWith('pageSteps.ts') &&
            !/parseBounded\(|pageCut\(/.test(readFileSync(path, 'utf8')))),
    );
    expect(offenders).toEqual([]);
  });
});
