import { describe, it, expect, vi } from 'vitest';
import TurndownService from 'turndown';
import { expectLinearGrowth, many } from '../tests/helpers/growth';
import { convertHtmlToMarkdown } from '../workers/analysis/htmlProcessing';
import { toMarkdown } from '../workers/analysis/pageSteps';
import { readWideElementsInGroups, WIDE_CHILDREN } from './wideTurndown';

// Some tests here compare run times and repeat each run. A slow machine needs more than the usual 10 s.
vi.setConfig({ testTimeout: 60_000 });

const service = () => new TurndownService({ headingStyle: 'atx', bulletListMarker: '-' });
const PARTS = (
  '<p>para</p>~ ~\n~text ~<b>b</b>~<i> i </i>~<br>~<p></p>~<li>it</li>~<h2>h</h2>~&nbsp;~|~* x~1. y~' +
  '<div><p>x</p>\n\n</div>~<a href="/x">l</a>~<code>c\n</code>~<pre>a\n\n\n</pre>~<pre><code>q\n</code></pre>~' +
  '<img src=x alt=y>~<span> </span>~<ul><li>a<li>b</ul>~<ol start=4><li>a<li>b</ol>~<!--c-->~<blockquote>q</blockquote>'
).split('~');
const PARENTS =
  'div,ul,ol,ol start="7",ol start="x",ol start="0",li,span,p,pre,code,blockquote,a href="/z",em,table'.split(
    ',',
  );

describe('readWideElementsInGroups', () => {
  it.each(PARENTS)('gives the output of Turndown for a wide <%s>', (parent) => {
    const plain = service();
    const grouped = readWideElementsInGroups(service());
    let seed = parent.length; // seeded, so a failure repeats
    const random = (n: number) =>
      Math.floor(((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * n);
    for (let run = 0; run < 6; run++) {
      const parts = Array.from({ length: 1 + random(8) }, () => PARTS[random(PARTS.length)]);
      const inner = many(WIDE_CHILDREN + random(600), () => parts[random(parts.length)]);
      const html = `<p>a</p>x<${parent}>${inner}</${parent.split(' ')[0]}>y<p>b</p>`;
      expect(grouped.turndown(html)).toBe(plain.turndown(html));
    }
  });
});

describe('convertHtmlToMarkdown', () => {
  it('gives the same text for a wide page as for its parts', async () => {
    const part = (i: number) => `<h2>Part ${i}</h2><p>Text <b>${i}</b></p><ul><li>a</li></ul>`;
    const whole = await convertHtmlToMarkdown(many(WIDE_CHILDREN, part));
    const parts = [];
    for (let i = 0; i < WIDE_CHILDREN; i++) parts.push(await convertHtmlToMarkdown(part(i)));
    expect(whole).toBe(parts.join('\n\n'));
  });

  it('keeps links and images on an element with very many attributes', async () => {
    const extra = many(300, (i) => ` data-x${i}="1"`);
    expect(
      await convertHtmlToMarkdown(
        `<p><a${extra} href="/a" title="t">l</a><img${extra} alt="i"></p>`,
      ),
    ).toBe('[l](/a "t")[Image: i]');
  });

  it('strips the tags of a page that is both very wide and very deep', async () => {
    const page = (depth: number) => `${'<div>'.repeat(depth)}${many(3_000, () => '<b>w</b> ')}`;
    expect(await convertHtmlToMarkdown(page(20))).toContain('**w** **w**');
    expect(await convertHtmlToMarkdown(page(900))).toMatch(/^w w w/);
  });
});

// The step itself: convertHtmlToMarkdown starts a second process for a large page, and that start is no growth.
describe('wide pages stay fast', () => {
  it.each<[string, (n: number) => string]>([
    ['many paragraphs', (n) => many(n, (i) => `<p>word ${i}</p>`)],
    ['a long numbered list', (n) => `<ol>${many(n, (i) => `<li>word ${i}</li>`)}</ol>`],
    ['many attributes', (n) => `<p ${many(n, (i) => ` a${i}=1`)}>x</p>`],
  ])('%s', (_name, page) => expectLinearGrowth(page, toMarkdown));
});
