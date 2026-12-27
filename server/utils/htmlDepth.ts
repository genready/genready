import * as cheerio from 'cheerio';
import { Parser, type TreeAdapter } from 'parse5';
import { adapter, type Htmlparser2TreeAdapterMap } from 'parse5-htmlparser2-tree-adapter';
import {
  hasChildren,
  isComment,
  isTag,
  isText,
  type ChildNode,
  type Document,
  type ParentNode,
} from 'domhandler';
import { useLinearDom } from './linearDom';

/**
 * Deepest element nesting we parse. The HTML parser behind cheerio.load and
 * JSDOM (parse5) walks its stack of open elements on most tokens, so it costs
 * about depth x tokens: 20,000 nested divs took 1.7 s on the shared event
 * loop, and a 5 MB page allows about a million. Real pages nest fewer than 100
 * levels (security audit run-3 follow-up).
 */
export const MAX_HTML_DEPTH = 1000;
/**
 * Most parser work, as characters x (open elements + active formatting
 * elements). 4.4 MB at depth 999 took
 * 3.9 s for each of the ~26 parses of a scan (4.4 billion); a 5 MB page at an
 * average depth of 60 uses 300 million.
 */
export const MAX_HTML_WORK = 600_000_000;
/**
 * Most elements the parser may create. Each formatting tag such as <i a=1>
 * can make it reopen every earlier one (n squared elements from n tags). Half
 * of the pages have fewer than 1,000 elements, and 99% fewer than 4,000.
 */
export const MAX_HTML_ELEMENTS = 80_000;
/** Most elements, texts and comments together. A page has two to three for each element. */
export const MAX_HTML_NODES = 250_000;
/** Most attributes the parser may create. A formatting tag that is reopened copies them again. */
export const MAX_HTML_ATTRIBUTES = 300_000;
/** Most characters in the names and values of all attributes, copies included. A page has up to 5 MB. */
export const MAX_HTML_ATTRIBUTE_TEXT = 6_000_000;
const CHUNK = 16384;

const DEPTH = Symbol('depth');
const EPOCH = Symbol('epoch');
type Depth = { [DEPTH]?: number; [EPOCH]?: number };

class Stop extends Error {
  constructor(readonly reason: 'depth' | 'work') {
    super(reason);
  }
}

/** The part of the parse5 tokenizer that ends the name of an attribute. */
interface AttributeReader {
  currentToken: { attrs: { name: string }[] };
  currentAttr: { name: string };
  _leaveAttrName(): void;
}

/**
 * parse5 compares each attribute with all earlier ones of its tag, to drop a
 * repeated name. From the 50th attribute on, this looks in a set of the names.
 */
function readAttributesOnce(tokenizer: AttributeReader): void {
  const leaveAttrName = tokenizer._leaveAttrName;
  let names = new Set<string>();
  tokenizer._leaveAttrName = () => {
    const { currentToken, currentAttr } = tokenizer;
    const { attrs } = currentToken;
    if (attrs.length < 50) return leaveAttrName.call(tokenizer);
    if (attrs.length === 50) names = new Set(attrs.map((attr) => attr.name));
    if (names.has(currentAttr.name)) return;
    names.add(currentAttr.name);
    attrs.push(currentAttr);
  };
}

/** Shared by the elements without attributes: the two objects take a third of the memory of a page. */
const NO_NAMESPACES: Record<string, string> = Object.freeze(Object.create(null));

const LONG_STRING = 1_000;

/**
 * parse5 adds each character to the text before it, and V8 keeps such a string
 * as a tree of its parts, 32 bytes for a character, until something reads it.
 * A search reads it, so a page of 5 MB does not hold 160 MB.
 */
function joinLongStrings(root: ParentNode): void {
  const join = (text: string) => text.length > LONG_STRING && text.indexOf('\0');
  const stack: ParentNode[] = [root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (isTag(node)) for (const name in node.attribs) join(node.attribs[name]);
    for (const child of node.children) {
      if (hasChildren(child)) stack.push(child);
      else if (isText(child) || isComment(child)) join(child.data);
    }
  }
}

export interface BoundedParse {
  /** The document, or for a fragment parse the fragment. */
  document: Document;
  /** Why the parser stopped before the end, or null. */
  cut: 'depth' | 'work' | null;
  /** The elements, texts, comments and attributes that the parser made. */
  size: number;
  /** The characters in the names and values of the attributes. */
  attributeText: number;
}

/**
 * Parse a page with parse5 as cheerio.load does, but stop when an element
 * would nest deeper than maxDepth, or the work or the element count gets too
 * large (then the cost stays near that of a big normal page). The parser
 * itself decides the depth, so no page shape can make it count fewer levels.
 */
export function parseBounded(
  html: string,
  {
    maxDepth = MAX_HTML_DEPTH,
    maxWork = MAX_HTML_WORK,
    maxElements = MAX_HTML_ELEMENTS,
    maxNodes = MAX_HTML_NODES,
    maxAttributes = MAX_HTML_ATTRIBUTES,
    maxAttributeText = MAX_HTML_ATTRIBUTE_TEXT,
    fragment = false,
  } = {},
): BoundedParse {
  // Element depth, cached per node. When the parser moves a node (the
  // adoption agency), the cached depths below it go stale, so every cache
  // from before the move is checked again by walking up the tree, once.
  let epoch = 0;
  const depthOf = (node: ParentNode & Depth): number => {
    if (node[EPOCH] === epoch) return node[DEPTH]!;
    let depth = 0;
    for (let n: ParentNode | null = node; n; n = n.parent) if (n.type === 'tag') depth++;
    node[DEPTH] = depth;
    node[EPOCH] = epoch;
    return depth;
  };
  let elements = 0;
  let nodes = 0;
  let attributes = 0;
  let attributeText = 0;
  const countAttributes = (attrs: { name: string; value: string }[]) => {
    attributes += attrs.length;
    for (const { name, value } of attrs) attributeText += name.length + value.length;
    if (attributes > maxAttributes || attributeText > maxAttributeText) throw new Stop('work');
  };
  const check = (parent: ParentNode, child: ChildNode & Depth) => {
    if (child[EPOCH] === undefined && ++nodes > maxNodes) throw new Stop('work');
    if (child.type !== 'tag') {
      child[EPOCH] = epoch;
      return;
    }
    if (child[EPOCH] !== undefined)
      epoch++; // inserted before: a move
    else if (++elements > maxElements) throw new Stop('work');
    const depth = depthOf(parent) + 1;
    if (depth > maxDepth) throw new Stop('depth');
    child[DEPTH] = depth;
    child[EPOCH] = epoch;
  };
  const treeAdapter: TreeAdapter<Htmlparser2TreeAdapterMap> = {
    ...adapter,
    createElement(tagName, namespace, attrs) {
      countAttributes(attrs);
      const element = adapter.createElement(tagName, namespace, attrs);
      // A second <html> or <body> tag adds its attributes to the first one.
      if (attrs.length === 0 && tagName !== 'html' && tagName !== 'body')
        element['x-attribsNamespace'] = element['x-attribsPrefix'] = NO_NAMESPACES;
      return element;
    },
    adoptAttributes(recipient, attrs) {
      countAttributes(attrs);
      adapter.adoptAttributes(recipient, attrs);
    },
    appendChild(parent: ParentNode, child: ChildNode) {
      check(parent, child);
      adapter.appendChild(parent, child);
    },
    insertText(parent: ParentNode, text: string) {
      const last = parent.lastChild;
      if (last && isText(last)) last.data += text;
      else treeAdapter.appendChild(parent, adapter.createTextNode(text));
    },
    // The reference is the last child or near it (an open table), so both
    // look from the end: a wide parent is not read again for each child.
    insertBefore(parent: ParentNode, child: ChildNode, ref: ChildNode) {
      check(parent, child);
      if (ref.prev) {
        ref.prev.next = child;
        child.prev = ref.prev;
      }
      ref.prev = child;
      child.next = ref;
      parent.children.splice(parent.children.lastIndexOf(ref), 0, child);
      child.parent = parent;
    },
    insertTextBefore(parent: ParentNode, text: string, ref: ChildNode) {
      const { prev } = ref;
      if (prev && isText(prev)) prev.data += text;
      else treeAdapter.insertBefore(parent, adapter.createTextNode(text), ref);
    },
  };
  const options = { treeAdapter, scriptingEnabled: true };
  const parser = fragment ? Parser.getFragmentParser(null, options) : new Parser(options);
  readAttributesOnce(parser.tokenizer as unknown as AttributeReader);
  // parse5 moves the children of an element one at a time from the front of
  // the list, which is quadratic in their number. This moves them in one pass.
  parser._adoptNodes = (donor: ParentNode, recipient: ParentNode) => {
    const moved = donor.children;
    donor.children = [];
    epoch++;
    const depth = depthOf(recipient) + 1;
    for (const child of moved as (ChildNode & Depth)[]) {
      child.prev = child.next = null;
      adapter.appendChild(recipient, child);
      child[DEPTH] = depth;
      child[EPOCH] = epoch;
    }
    if (depth > maxDepth && moved.some((child) => child.type === 'tag')) throw new Stop('depth');
  };
  const result = (cut: BoundedParse['cut']): BoundedParse => {
    const document = fragment ? parser.getFragment() : parser.document;
    joinLongStrings(document);
    return { document, cut, size: nodes + attributes, attributeText };
  };
  let work = 0;
  try {
    // Fed in chunks so the work can be measured between them.
    for (let i = 0; i < html.length || i === 0; i += CHUNK) {
      const last = i + CHUNK >= html.length;
      parser.tokenizer.write(html.slice(i, i + CHUNK), last);
      // Most tokens walk the open elements; formatting tags also walk the
      // list of active formatting elements (unbounded with distinct attributes).
      work +=
        CHUNK * (parser.openElements.stackTop + 1 + parser.activeFormattingElements.entries.length);
      if (!last && work > maxWork) {
        parser.tokenizer.write('', true);
        return result('work');
      }
    }
  } catch (err) {
    if (err instanceof Stop) return result(err.reason);
    throw err;
  }
  return result(null);
}

/**
 * cheerio.load for scanned pages: a page that nests too deep or makes the
 * parser work too hard is parsed up to the cut, and find(), remove() and map()
 * read a wide page in one pass. HTML only (no xml option).
 */
export function loadHtml(...args: Parameters<typeof cheerio.load>): cheerio.CheerioAPI {
  const [content, options, isDocument = true] = args;
  if (typeof content !== 'string') return useLinearDom(cheerio.load(content, options, isDocument));
  const { document } = parseBounded(content, { fragment: !isDocument });
  return useLinearDom(cheerio.load(document, options, isDocument));
}
