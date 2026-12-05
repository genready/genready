import * as cheerio from 'cheerio';
import { Parser, type TreeAdapter } from 'parse5';
import { adapter, type Htmlparser2TreeAdapterMap } from 'parse5-htmlparser2-tree-adapter';
import type { ChildNode, Document, ParentNode } from 'domhandler';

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
 * can make it reopen every earlier one (n squared elements from n tags); a
 * normal 5 MB page has well under 100,000.
 */
export const MAX_HTML_ELEMENTS = 250_000;
const CHUNK = 16384;

const DEPTH = Symbol('depth');
const EPOCH = Symbol('epoch');
type Depth = { [DEPTH]?: number; [EPOCH]?: number };

class Stop extends Error {
  constructor(readonly reason: 'depth' | 'work') {
    super(reason);
  }
}

export interface BoundedParse {
  /** The document, or for a fragment parse the fragment. */
  document: Document;
  /** Why the parser stopped before the end, or null. */
  cut: 'depth' | 'work' | null;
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
  const check = (parent: ParentNode, child: ChildNode & Depth) => {
    if (child.type !== 'tag') return;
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
    appendChild(parent: ParentNode, child: ChildNode) {
      check(parent, child);
      adapter.appendChild(parent, child);
    },
    insertBefore(parent: ParentNode, child: ChildNode, ref: ChildNode) {
      check(parent, child);
      adapter.insertBefore(parent, child, ref);
    },
  };
  const options = { treeAdapter, scriptingEnabled: true };
  const parser = fragment ? Parser.getFragmentParser(null, options) : new Parser(options);
  const result = (cut: BoundedParse['cut']): BoundedParse => ({
    document: fragment ? parser.getFragment() : parser.document,
    cut,
  });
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
 * parser work too hard is parsed up to the cut. HTML only (no xml option).
 */
export function loadHtml(...args: Parameters<typeof cheerio.load>): cheerio.CheerioAPI {
  const [content, options, isDocument = true] = args;
  if (typeof content !== 'string') return cheerio.load(content, options, isDocument);
  const { document } = parseBounded(content, { fragment: !isDocument });
  return cheerio.load(document, options, isDocument);
}
