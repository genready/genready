import type { Cheerio, CheerioAPI } from 'cheerio';
import { hasChildren, isTag, type AnyNode, type Element, type ParentNode } from 'domhandler';

/**
 * cheerio's find(), remove() and map(), with the same result in one pass.
 *
 * cheerio's own versions are quadratic in the width of a page:
 * - find() first drops every context child that another one contains
 *   (removeSubsets in domutils), and looks each of them up in the whole list;
 * - remove() searches the list of siblings again for each element;
 * - map() copies the whole result for each element.
 * No release of cheerio or domutils changes this.
 */

/**
 * A list of compound selectors: tags, classes, ids, attributes. Such a selector
 * reads one element only, so a filter over the descendants gives what find()
 * gives. Anything else (combinators, pseudo-classes) goes to cheerio's find().
 */
const COMPOUND = String.raw`(?:[\w*.#-]|\[[^\]]*\])+`;
const COMPOUND_LIST = new RegExp(String.raw`^\s*${COMPOUND}(?:\s*,\s*${COMPOUND})*\s*$`);

/** The nodes that no other node of the list contains, in the order of the list, each once. */
function outermost(nodes: AnyNode[]): AnyNode[] {
  const listed = new Set(nodes);
  // For each ancestor seen so far: is a node above it in the list?
  const covered = new Map<ParentNode, boolean>();
  const isCovered = (start: ParentNode | null): boolean => {
    const path: ParentNode[] = [];
    let result = false;
    for (let node = start; node; node = node.parent) {
      const known = listed.has(node) || covered.get(node);
      if (known !== undefined) {
        result = known;
        break;
      }
      path.push(node);
    }
    for (const node of path) covered.set(node, result);
    return result;
  };
  return [...listed].filter((node) => !isCovered(node.parent));
}

/**
 * Every element below the nodes, in document order. As in cheerio, the content
 * of a <template> counts only when the search starts at the top of a document.
 */
function descendants(nodes: AnyNode[]): Element[] {
  // The elements whose child elements count. The content of a template is a
  // document node: it is never in here, so what is in it does not count.
  const inside = nodes.every((node) => isTag(node) && node.parent && isTag(node.parent))
    ? new Set<AnyNode | null>(nodes)
    : null;
  const found: Element[] = [];
  const stack: AnyNode[] = [];
  const push = (children: AnyNode[]) => {
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
  };
  const top = nodes.flatMap((node) => (hasChildren(node) ? node.children.filter(isTag) : []));
  for (const node of outermost(top)) {
    stack.push(node);
    while (stack.length > 0) {
      const next = stack.pop()!;
      if (isTag(next) && (!inside || inside.has(next) || inside.has(next.parent))) {
        found.push(next);
        inside?.add(next);
      }
      if (hasChildren(next)) push(next.children);
    }
  }
  return found;
}

/** The most children, or attributes, that one node of the tree has. */
export function widestNode(root: ParentNode): number {
  let widest = 0;
  const stack: ParentNode[] = [root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    const { children } = node;
    const attributes = isTag(node) ? Object.keys(node.attribs).length : 0;
    widest = Math.max(widest, children.length, attributes);
    for (const child of children) if (hasChildren(child)) stack.push(child);
  }
  return widest;
}

/** The nesting levels of all elements together: what a reader costs that reads the text again at each level. */
export function nestedSize(root: ParentNode): number {
  let size = 0;
  const stack: [ParentNode, number][] = [[root, 0]];
  while (stack.length > 0) {
    const [node, depth] = stack.pop()!;
    size += depth;
    for (const child of node.children) if (hasChildren(child)) stack.push([child, depth + 1]);
  }
  return size;
}

/** Take the nodes out of the tree: relink the siblings, then compact each list of children once. */
function detach(nodes: AnyNode[]): void {
  const removed = new Set(nodes);
  const parents = new Set<ParentNode>();
  for (const node of removed) {
    if (node.prev) node.prev.next = node.next;
    if (node.next) node.next.prev = node.prev;
    if (node.parent) parents.add(node.parent);
    node.prev = node.next = node.parent = null;
  }
  for (const { children } of parents) {
    let kept = 0;
    for (const child of children) if (!removed.has(child)) children[kept++] = child;
    children.length = kept;
  }
}

/** Give the elements of one loaded page the versions that stay fast on wide pages. */
export function useLinearDom($: CheerioAPI): CheerioAPI {
  const { find } = $.fn;
  Object.assign($.fn, {
    find(this: Cheerio<AnyNode>, selector?: unknown) {
      if (typeof selector !== 'string' || !COMPOUND_LIST.test(selector))
        return find.call(this, selector as string);
      const nodes = this.toArray();
      // $(selector) searches a whole page from its one <html>: nothing to compare.
      if (nodes.length === 1 && nodes[0].type === 'root' && this.children().length <= 1)
        return find.call(this, selector);
      const all = this._make(descendants(nodes));
      return this._make(all.filter(selector).toArray());
    },
    remove(this: Cheerio<AnyNode>, selector?: string) {
      detach((selector ? this.filter(selector) : this).toArray());
      return this;
    },
    map(this: Cheerio<AnyNode>, fn: (this: AnyNode, i: number, el: AnyNode) => unknown) {
      const values: unknown[] = [];
      this.each((i, el) => {
        const value = fn.call(el, i, el);
        if (Array.isArray(value)) for (const item of value) values.push(item);
        else if (value !== null && value !== undefined) values.push(value);
      });
      return this._make(values as AnyNode[]);
    },
  });
  return $;
}
