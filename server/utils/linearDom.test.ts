import { describe, it, expect, vi } from 'vitest';
import * as cheerio from 'cheerio';
import type { AnyNode } from 'domhandler';
import { expectLinearGrowth, many } from '../tests/helpers/growth';
import { loadHtml } from './htmlDepth';
import { markupCost, widestNode } from './linearDom';

// Some tests here compare run times and repeat each run. A slow machine needs more than the usual 10 s.
vi.setConfig({ testTimeout: 60_000 });

// cheerio's find(), map() and remove() compare every sibling with every other
// one. loadHtml gives pages versions of the three that give the same result in
// one pass. Every test here compares them with the ones of cheerio itself.

const TAGS = ['div', 'p', 'a', 'main', 'article', 'nav', 'span', 'ul', 'li', 'template', 'svg'];

/** Seeded, so a failure repeats. */
function randomPages(count: number): string[] {
  let seed = 11;
  const random = (n: number) =>
    Math.floor(((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * n);
  const node = (depth: number): string => {
    const kind = random(12);
    if (kind === 0) return `<!-- c${random(9)} -->`;
    if (kind <= 2) return ` text ${random(99)} `;
    const tag = TAGS[random(TAGS.length)];
    const attributes = [' class="x"', ' class="x y"', ' href="/a"', ' id="n"', ''][random(5)];
    const children = depth > 4 ? '' : many(random(5), () => node(depth + 1));
    return `<${tag}${attributes}>${children}</${tag}>`;
  };
  return Array.from({ length: count }, () => many(5, () => node(0)));
}

const PAGES = [
  '',
  '<main><main><a href="/1">1</a></main><a href="/2">2</a></main><main></main>',
  '<article>a<article>b<a>c</a></article></article><a>d</a>',
  '<template class="x"><a>s</a><main><a>t</a></main></template>',
  '<template><div><a href="/t">in a template</a></div></template><a href="/o">out</a>',
  '<main><template><a>t</a><div class="x"><a>u</a></div></template><a>out</a></main>',
  '<script>let a = "<a>";</script><style>a{}</style><a>x</a><!-- <a> -->',
  '<table><tr><th>h<td>1<tr><td><table><tr><th>n</table></table>',
  ...randomPages(30),
];

const CONTEXTS = [
  'html',
  'body',
  'main',
  'main, article',
  'main, .x',
  'div, a',
  'template',
  'template *',
  '*',
  '.none',
];
const SELECTORS = [
  '',
  'a',
  'a[href]',
  '*',
  '.x',
  'p, li, .y',
  '.x.y, #n, svg',
  '[class*="x"]',
  'script, style, template',
  // Not in the fast path: these must reach cheerio unchanged.
  'div a',
  'main > a',
  '> a',
  '+ a',
  'a:first',
  ':not(.x)',
  ':scope a',
  'div:has(a)',
];

/** Node paths, so that nodes of two parses of one page compare as equal. */
const pathOf = (node: AnyNode): string =>
  node.parent
    ? `${pathOf(node.parent as AnyNode)}/${node.parent.children.indexOf(node as never)}`
    : '';
const paths = (found: { toArray(): AnyNode[] }) => found.toArray().map(pathOf);

const both = (html: string) => [cheerio.load(html), loadHtml(html)] as const;

/** Every link of the tree, not only the markup: later steps use next() and prev(). */
function links($: cheerio.CheerioAPI): string[] {
  const out: string[] = [];
  const visit = (node: AnyNode) => {
    out.push(`${pathOf(node)} ${node.type} <${node.prev ? pathOf(node.prev) : ''}`);
    out.push(node.next ? pathOf(node.next) : 'last');
    if ('children' in node) node.children.forEach(visit);
  };
  visit($.root()[0]);
  return out;
}

describe('a page from loadHtml reads the same as a page from cheerio', () => {
  it('finds the same elements in the same order', () => {
    for (const html of PAGES) {
      const [a, b] = both(html);
      for (const context of CONTEXTS)
        for (const selector of SELECTORS)
          expect(paths(b(context).find(selector)), `${context} | ${selector}`).toEqual(
            paths(a(context).find(selector)),
          );
    }
  });

  it('finds the same from a set that is out of order or has duplicates', () => {
    const run = ($: cheerio.CheerioAPI) => {
      const set = [...$('a, main').toArray().reverse(), ...$('main').toArray()];
      return paths($(set).find('a, main'));
    };
    for (const html of PAGES) {
      const [a, b] = both(html);
      expect(run(b), html).toEqual(run(a));
    }
  });

  it('finds inside a copy, by node, and goes back with end()', () => {
    const [a, b] = both(PAGES[1]);
    expect(b('body').clone().find('a').length).toBe(a('body').clone().find('a').length);
    expect(b('main').find(b('a')).length).toBe(a('main').find(a('a')).length);
    const main = b('main');
    expect(main.find('a').end()).toBe(main);
  });

  it('removes the same nodes and keeps the links between the others', () => {
    for (const html of PAGES)
      for (const selector of ['a', '.x', 'div, a', 'main, article', '*', 'template', 'li']) {
        const [a, b] = both(html);
        const removed = b(selector).remove();
        expect(paths(removed)).toEqual(paths(a(selector).remove()));
        expect(b.html(), `${selector} | ${html}`).toBe(a.html());
        expect(links(b), `${selector} | ${html}`).toEqual(links(a));
        expect(removed.toArray().every((n) => !n.parent && !n.prev && !n.next)).toBe(true);
      }
  });

  it('removes with a filter, twice, and from nothing', () => {
    const run = ($: cheerio.CheerioAPI) => {
      const links = $('a, main');
      links.remove('a');
      links.remove('a');
      $('.none').remove();
      return $.html();
    };
    for (const html of PAGES) {
      const [a, b] = both(html);
      expect(run(b)).toBe(run(a));
    }
  });

  it('maps the same values', () => {
    const run = ($: cheerio.CheerioAPI) => [
      $('a')
        .map((i, el) => `${i}${$(el).text()}`)
        .get(),
      $('*')
        .map((i) => (i % 2 ? null : i))
        .get(), // null is left out
      $('*')
        .map((i) => [i, [i]])
        .get(), // an array is spread, one level
      $('.none')
        .map(() => 1)
        .get(),
      paths($('a').map((_, el) => el.parent)),
      $('a')
        .map(function () {
          return $(this).attr('href');
        })
        .get(),
    ];
    for (const html of PAGES) {
      const [a, b] = both(html);
      expect(run(b)).toEqual(run(a));
    }
  });
});

describe('wide pages stay fast', () => {
  it.each<[string, (i: number) => string, ($: cheerio.CheerioAPI) => unknown]>([
    ['find in one wide element', () => '<i></i>', ($) => $('body').find('a[href]')],
    ['find in many elements', () => '<main><a>x</a></main>', ($) => $('main').find('a')],
    ['remove many siblings', () => '<nav>x</nav>', ($) => $('nav').remove()],
    ['map many siblings', () => '<p>x</p>', ($) => $('p').map((i) => i)],
  ])('%s', (_name, part, run) => expectLinearGrowth((n) => loadHtml(many(n, part)), run));
});

describe('markupCost', () => {
  const cost = (body: string) => markupCost(loadHtml(body).root()[0]);

  it('adds up the levels of all elements and of all characters', () => {
    // html 1, head and body 2, div 3, i 4, b 4. The text is on level 3.
    expect(cost('<div>abc<i></i>de<b></b></div>')).toBe(500 * 16 + 5 * 4);
  });

  it('counts the marks that quotes and lists put before each line', () => {
    const lines = 'a\n'.repeat(100);
    const marks = (open: string) =>
      cost(open + lines) - cost(open.replace(/ul|ol|li|bl\w+/g, 'b') + lines);
    // Two marks before each line. Each element adds two lines of its own.
    expect(marks('<blockquote><blockquote>')).toBe(100 * 2 * 4 + 2 * 2 * (1 + 4));
    expect(marks('<ul><li><ol><li>')).toBe(100 * 2 * 4 + 2 * 2 * (1 + 1 + 4));
  });
});

describe('widestNode', () => {
  it('gives the most child elements or attributes of one node', () => {
    const widest = (html: string) => widestNode(loadHtml(html).root()[0]);
    expect(widest('<p>a</p><div><i></i><i></i><i></i>text</div>')).toBe(3);
    // Texts between the elements do not count, but texts alone do, two for one.
    expect(widest(`<p>${'<br> '.repeat(9)}</p>`)).toBe(9);
    expect(widest(`<p>${'a<!-- -->'.repeat(9)}</p>`)).toBe(9);
    expect(widest(`<p ${many(9, (i) => ` a${i}`)}>a</p>`)).toBe(9);
  });
});
