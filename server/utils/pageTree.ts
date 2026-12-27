/**
 * One tree for each version of a page in a scan.
 *
 * About 15 steps of a scan read the same page. Each of them used to parse it
 * for itself, and the parses were half of the memory and of the time of a scan.
 * Now the first step parses the page, and the others get the same tree.
 *
 * - `readPage` is for a step that only reads. It must not change the tree:
 *   the next step sees the change. server/tests/sharedPageTree.test.ts checks this.
 * - `copyPage` is for a step that removes or changes elements.
 */
import { AsyncLocalStorage } from 'async_hooks';
import type { CheerioAPI } from 'cheerio';
import {
  cloneNode,
  hasChildren,
  isTag,
  Element,
  type AnyNode,
  type ChildNode,
  type Document,
  type ParentNode,
} from 'domhandler';
import { loadHtml, parseBounded, type BoundedParse } from './htmlDepth';

interface PageTree extends Omit<BoundedParse, 'document'> {
  html: string;
  $: CheerioAPI;
}

/**
 * The tree of the running scan. Only the last version is kept: a scan is done
 * with the raw page when it starts to read the rendered one.
 */
interface Store {
  tree: PageTree | null;
  isOver: boolean;
}
const scans = new AsyncLocalStorage<Store>();

function treeOf(html: string): PageTree {
  const store = scans.getStore();
  if (store?.tree?.html === html) return store.tree;
  const { document, ...facts } = parseBounded(html);
  const tree = { html, ...facts, $: loadHtml(document) };
  if (store && !store.isOver) store.tree = tree;
  return tree;
}

/** Runs one scan: its steps share the tree of the page. The tree goes away with the scan. */
export async function withPageTree<T>(scan: () => Promise<T>): Promise<T> {
  const store: Store = { tree: null, isOver: false };
  try {
    return await scans.run(store, scan);
  } finally {
    // Work that the scan left behind, such as a screenshot, still holds the store.
    store.isOver = true;
    store.tree = null;
  }
}

/** The page for a step that only reads: do not change it. Outside a scan it is a new parse. */
export function readPage(html: string): CheerioAPI {
  return treeOf(html).$;
}

/** Why the parser stopped before the end of the page, or null. */
export function pageCut(html: string): BoundedParse['cut'] {
  return treeOf(html).cut;
}

/** The number of elements, texts, comments and attributes of the page, and the length of its attributes. */
export function pageSize(html: string): Pick<BoundedParse, 'size' | 'attributeText'> {
  const { size, attributeText } = treeOf(html);
  return { size, attributeText };
}

/** A node without its children. The strings are the ones of the original. */
function copyNode(node: AnyNode): AnyNode {
  if (!isTag(node)) return cloneNode(node);
  const copy = new Element(node.name, Object.assign(Object.create(null), node.attribs));
  copy.namespace = node.namespace;
  copy['x-attribsNamespace'] = node['x-attribsNamespace'];
  copy['x-attribsPrefix'] = node['x-attribsPrefix'];
  return copy;
}

function copyTree(root: Document, leftOut: Set<AnyNode>): Document {
  const copy = copyNode(root) as Document;
  const stack: [from: ParentNode, to: ParentNode][] = [[root, copy]];
  while (stack.length > 0) {
    const [from, to] = stack.pop()!;
    let prev: ChildNode | null = null;
    for (const child of from.children) {
      if (leftOut.has(child)) continue;
      const node = copyNode(child) as ChildNode;
      node.parent = to;
      node.prev = prev;
      if (prev) prev.next = node;
      to.children.push(node);
      prev = node;
      if (hasChildren(child)) stack.push([child, node as ParentNode]);
    }
  }
  return copy;
}

/**
 * A copy of the page, for a step that changes it. `without` is a selector of
 * the elements to leave out: the result of `remove()` on them, for less work.
 */
export function copyPage(html: string, without?: string): CheerioAPI {
  const $ = readPage(html);
  const leftOut = new Set<AnyNode>(without ? $(without).toArray() : []);
  return loadHtml(copyTree($.root()[0] as unknown as Document, leftOut));
}
