import {
  hasChildren,
  isComment,
  isTag,
  isText,
  type AnyNode,
  type ChildNode,
  type Element,
  type ParentNode,
} from 'domhandler';
import { detach } from './linearDom';

/**
 * Text of page elements at a cost that does not depend on how they nest.
 *
 * cheerio's text() is one pass over an element, but a check that calls it for
 * each element of a selection reads the inner text again at every level. The
 * readers here stop at a length that no real quote, heading or cell reaches.
 */

/** The start of the text of a node, up to max characters: text().slice(0, max) without the rest. */
export function textUpTo(node: AnyNode | AnyNode[], max: number): string {
  let text = '';
  const stack: AnyNode[] = Array.isArray(node) ? [...node].reverse() : [node];
  while (stack.length > 0 && text.length < max) {
    const next = stack.pop()!;
    if (isText(next)) text += next.data;
    else if (hasChildren(next) && !isComment(next))
      for (let i = next.children.length - 1; i >= 0; i--) stack.push(next.children[i]);
  }
  return text.length > max ? text.slice(0, max) : text;
}

/** The text of nodes without the elements of these names inside them. Changes nothing, and needs no copy. */
export function textWithout(nodes: AnyNode[], names: string[]): string {
  const leftOut = new Set(names);
  const parts: string[] = [];
  const pushChildren = (node: ParentNode) => {
    for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]);
  };
  const stack: AnyNode[] = [];
  for (const root of nodes) {
    if (isText(root)) parts.push(root.data);
    else if (hasChildren(root)) pushChildren(root);
    while (stack.length > 0) {
      const node = stack.pop()!;
      if (isText(node)) parts.push(node.data);
      else if (hasChildren(node) && !(isTag(node) && leftOut.has(node.name))) pushChildren(node);
    }
  }
  return parts.join('');
}

/**
 * A pattern such as \s*x reads a run of whitespace again from each place in it,
 * so a run costs its length squared. A page with more than this in all its runs
 * gets short ones. One run of 10,000 characters is still below it.
 */
const MAX_WHITESPACE_COST = 100_000_000;
const SHORT_RUN = 100;
/** A <br> in Markdown: two spaces and a line end. */
const BREAK_LENGTH = 3;

/** Make the runs of whitespace short in a text that has very long ones. */
export function capWhitespaceRuns(text: string): string {
  if (text.length ** 2 <= MAX_WHITESPACE_COST) return text;
  let cost = 0;
  for (const [run] of text.matchAll(/\s{100,}/g)) cost += run.length ** 2;
  if (cost <= MAX_WHITESPACE_COST) return text;
  return text.replace(/\s{2,}/g, (run) => run.slice(0, SHORT_RUN));
}

/**
 * The same for the texts of a page: a run can go through elements and
 * comments, and a <br> is a line end in it.
 */
export function capWhitespaceRunsIn(root: ParentNode): void {
  if (whitespaceCost(root, Infinity) > MAX_WHITESPACE_COST) whitespaceCost(root, SHORT_RUN);
}

/** The attributes that Markdown shows. */
const SHOWN_ATTRIBUTES = ['title', 'alt', 'href'];

/** The cost of the runs of whitespace below a node. Cuts each run after `max` characters. */
function whitespaceCost(root: ParentNode, max: number): number {
  const extraBreaks: ChildNode[] = [];
  let cost = 0;
  let run = 0;
  const endRun = () => {
    cost += run ** 2;
    run = 0;
  };
  /** Adds a text to the current run, and gives the part of it to keep. */
  const read = (text: string): string => {
    let kept = '';
    for (const part of text.match(/\s+|\S+/g) ?? []) {
      const isWord = /\S/.test(part[0]);
      if (isWord) endRun();
      if (max < Infinity) kept += isWord ? part : part.slice(0, Math.max(0, max - run));
      if (!isWord) run += part.length;
    }
    return max < Infinity ? kept : text;
  };
  const readAttributes = ({ attribs }: Element) => {
    const textRun = run;
    for (const name of SHOWN_ATTRIBUTES) {
      if (!attribs[name]) continue;
      run = 0;
      attribs[name] = read(attribs[name]);
      endRun();
    }
    run = textRun;
  };
  const stack: ChildNode[] = [...root.children].reverse();
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (isText(node)) node.data = read(node.data);
    if (isTag(node)) readAttributes(node);
    if (isTag(node) && node.name === 'br') {
      if (run + BREAK_LENGTH > max) extraBreaks.push(node);
      run += BREAK_LENGTH;
    } else if (hasChildren(node) && !isComment(node)) {
      for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]);
    }
  }
  endRun();
  detach(extraBreaks);
  return cost;
}

/** Reads the text of many elements, and stops when it has read `left` characters in total. */
export class TextBudget {
  constructor(private left: number) {}

  get isSpent(): boolean {
    return this.left <= 0;
  }

  /** The start of the text of a node, up to max characters or the rest of the budget. */
  read(node: AnyNode | null | undefined, max = Infinity): string {
    if (!node || this.left <= 0) return '';
    const text = textUpTo(node, Math.min(max, this.left));
    this.left -= text.length;
    return capWhitespaceRuns(text);
  }
}

/** The words of a text, seen from outside: enough to join it to another text. */
interface WordCount {
  words: number;
  isEmpty: boolean;
  startsInWord: boolean;
  endsInWord: boolean;
}

const NO_TEXT: WordCount = { words: 0, isEmpty: true, startsInWord: false, endsInWord: false };

function join(a: WordCount, b: WordCount): WordCount {
  if (a.isEmpty) return b;
  if (b.isEmpty) return a;
  return {
    words: a.words + b.words - (a.endsInWord && b.startsInWord ? 1 : 0),
    isEmpty: false,
    startsInWord: a.startsInWord,
    endsInWord: b.endsInWord,
  };
}

function countOf(text: string): WordCount {
  if (text === '') return NO_TEXT;
  const word = /\S+/g;
  let words = 0;
  while (word.test(text)) words++;
  return {
    words,
    isEmpty: false,
    startsInWord: /^\S/.test(text),
    endsInWord: /\S/.test(text[text.length - 1]),
  };
}

/**
 * The number of words in the text of a selection, as $(selection).text() has
 * them: an element inside another one of the selection counts again. Each node
 * is read once, and no list of words is made.
 */
export function countWords(selection: AnyNode[]): number {
  const counts = new Map<AnyNode, WordCount>();
  // Children before parents, without recursion.
  for (const root of selection) {
    const stack: [AnyNode, boolean][] = [[root, false]];
    while (stack.length > 0) {
      const [node, areChildrenDone] = stack.pop()!;
      if (counts.has(node)) continue;
      if (isText(node)) counts.set(node, countOf(node.data));
      else if (!hasChildren(node) || isComment(node)) counts.set(node, NO_TEXT);
      else if (areChildrenDone)
        counts.set(
          node,
          node.children.reduce((sum, child) => join(sum, counts.get(child)!), NO_TEXT),
        );
      else {
        stack.push([node, true]);
        for (const child of node.children) stack.push([child, false]);
      }
    }
  }
  return selection.reduce((sum, node) => join(sum, counts.get(node)!), NO_TEXT).words;
}
