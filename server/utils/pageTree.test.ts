import { describe, expect, it } from 'vitest';
import { hasChildren, isTag, type AnyNode, type Document, type ParentNode } from 'domhandler';
import { loadHtml } from './htmlDepth';
import { copyPage, pageCut, pageSize, readPage, withPageTree } from './pageTree';

const PAGES: Record<string, string> = {
  article: `<!DOCTYPE html><html lang="en"><head><title>A &amp; B</title><style>.a{}</style></head>
    <body class="x"><header><nav><a href="/">Home</a></nav></header><main><h1 id=t>Title</h1>
    <p>One<!-- note --><b>two</b></p><aside>Side <script>1</script></aside></main><footer>End</footer></body></html>`,
  broken: '<p>One<div><b>two<i>three</b>four</i><table><tr><td>cell<p>x</table><li>loose',
  template:
    '<body><template><nav>in</nav><p>kept</p></template><svg viewBox="0 0 1 1"><path d="M0"/></svg>',
  namespaces: '<svg xlink:href="#a"><use xlink:href="#b"/></svg><math><mi>x</mi></math>',
  nested: `${'<div><nav>'.repeat(20)}text${'</nav></div>'.repeat(20)}`,
  names: '<p constructor="a" __proto__="b" toString="c">x</p>',
  text: 'Only text',
  empty: '',
};
const SELECTOR = 'nav, header, footer, aside, script, style';

/** Everything that a step can see of a tree, and a check that its links fit together. */
function shapeOf(root: ParentNode): unknown[] {
  const shape: unknown[] = [];
  const visit = (node: AnyNode, depth: number) => {
    const { prev, next, parent, children, ...rest } = node as unknown as Record<string, unknown>;
    shape.push([
      depth,
      node.type,
      JSON.stringify(rest),
      Object.getPrototypeOf(node).constructor.name,
    ]);
    if (!hasChildren(node)) return;
    node.children.forEach((child, i) => {
      expect(child.parent).toBe(node);
      expect(child.prev).toBe(node.children[i - 1] ?? null);
      expect(child.next).toBe(node.children[i + 1] ?? null);
      visit(child, depth + 1);
    });
  };
  visit(root as AnyNode, 0);
  return shape;
}
const rootOf = ($: ReturnType<typeof loadHtml>) => $.root()[0] as unknown as Document;

describe('the tree of a page in one scan', () => {
  it('is made once for each version of the page', async () => {
    await withPageTree(async () => {
      const raw = readPage(PAGES.article);
      expect(readPage(PAGES.article)).toBe(raw);
      await new Promise((resolve) => setTimeout(resolve, 1));
      expect(readPage(PAGES.article)).toBe(raw);
      const rendered = readPage(PAGES.broken);
      expect(rendered).not.toBe(raw);
      expect(readPage(PAGES.broken)).toBe(rendered);
    });
  });

  it('is not shared between two scans of the same page at the same time', async () => {
    const [a, b] = await Promise.all(
      [1, 2].map(() => withPageTree(async () => readPage(PAGES.article))),
    );
    expect(a).not.toBe(b);
  });

  it('is a new one for each call outside a scan', () => {
    expect(readPage(PAGES.article)).not.toBe(readPage(PAGES.article));
  });

  it('is not kept after the scan, also when the scan fails', async () => {
    let late: (() => unknown) | undefined;
    let during: unknown;
    const scan = withPageTree(async () => {
      during = readPage(PAGES.article);
      late = () => readPage(PAGES.article);
      // Work that goes on after the scan, such as the screenshot, still sees the store.
      setTimeout(() => (during = [during, late!(), late!()]), 5);
      throw new Error('The scan failed');
    });
    await expect(scan).rejects.toThrow('The scan failed');
    await new Promise((resolve) => setTimeout(resolve, 20));
    const [first, second, third] = during as unknown[];
    expect(new Set([first, second, third]).size).toBe(3);
  });

  it('has a size', async () => {
    await withPageTree(async () => {
      const { size } = pageSize('');
      expect(pageSize('<p title="ab">x</p>'.repeat(100))).toEqual({
        size: size + 300,
        attributeText: 700,
      });
    });
  });

  it('says where the parser stopped', async () => {
    const deep = '<div>'.repeat(1500);
    await withPageTree(async () => {
      expect(pageCut(deep)).toBe('depth');
      expect(pageCut(PAGES.article)).toBeNull();
    });
    expect(pageCut(deep)).toBe('depth');
  });
});

describe.each(Object.entries(PAGES))('a copy of the page: %s', (_name, html) => {
  it('is the same as a new parse', () => {
    const copy = copyPage(html);
    expect(shapeOf(rootOf(copy))).toEqual(shapeOf(rootOf(loadHtml(html))));
    expect(copy.html()).toBe(loadHtml(html).html());
  });

  it('without some elements is the same as a new parse after remove()', () => {
    const expected = loadHtml(html);
    expected(SELECTOR).remove();
    const copy = copyPage(html, SELECTOR);
    expect(shapeOf(rootOf(copy))).toEqual(shapeOf(rootOf(expected)));
    expect(copy.html()).toBe(expected.html());
    expect(copy('body').text()).toBe(expected('body').text());
  });

  it('can change, and the shared tree stays the same', async () => {
    await withPageTree(async () => {
      const shared = rootOf(readPage(html));
      const before = shapeOf(shared);
      for (const copy of [copyPage(html), copyPage(html, SELECTOR)]) {
        copy('*').each((_, el) => {
          if (isTag(el)) el.attribs.changed = 'yes';
        });
        copy('p, svg, title').remove();
        copy('body').append('<b>new</b>');
        copy('b').text('other');
      }
      expect(readPage(html).root()[0]).toBe(shared);
      expect(shapeOf(shared)).toEqual(before);
    });
  });
});
