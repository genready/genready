import type TurndownService from 'turndown';

/**
 * Turndown for pages of any width, with the output of Turndown itself.
 *
 * Turndown adds the text of each child to the text before it, and reads the
 * end of that text first. This copies the whole text for each child, so the
 * cost is quadratic in the number of children of one element. Here the children
 * of a wide element are converted in groups, and the groups are joined once.
 */

/** Children of one element from which the groups pay off. Pages below it use Turndown as it is. */
export const WIDE_CHILDREN = 1000;
const GROUP = 250;
/** Text at both ends of a group: keeps the line breaks there, which Turndown trims. */
const EDGE = '|';

/** What Turndown reads of a node of the DOM that it made. */
interface DomNode {
  nodeType: number;
  nodeName: string;
  childNodes: ArrayLike<DomNode>;
  children?: ArrayLike<DomNode>;
  getAttribute?(name: string): string | null;
}

/** A text node. Turndown copies the text of a node inside code as it is, without escapes. */
const textNode = (text: string) => ({
  nodeType: 3,
  nodeName: '#text',
  nodeValue: text,
  textContent: '',
  parentNode: { isCode: true },
});

/** Joins texts as Turndown does: between two texts, the longer run of line breaks, two at most. */
function joinTexts(texts: string[]): string {
  const parts: string[] = [];
  let breaks = 0;
  for (const text of texts) {
    const body = text.replace(/^\n+/, '');
    breaks = Math.min(2, Math.max(breaks, text.length - body.length));
    if (body === '') continue;
    let end = body.length;
    while (body[end - 1] === '\n') end--;
    parts.push('\n'.repeat(breaks), body.slice(0, end));
    breaks = Math.min(2, body.length - end);
  }
  return parts.join('') + '\n'.repeat(breaks);
}

/** The Markdown of the children of one wide element. */
function convertChildren(service: TurndownService, parent: DomNode): string {
  const kids = Array.from(parent.childNodes);
  const texts: string[] = [];
  const isOrdered = parent.nodeName === 'OL';
  const start = isOrdered ? parent.getAttribute!('start') : null;
  let nextNumber = start ? Number(start) : 1;

  for (let i = 0; i < kids.length; i += GROUP) {
    const group = kids.slice(i, i + GROUP);
    if (isOrdered) {
      // An item finds its number by its place in the list: here, in the group.
      const items = group.filter((kid) => kid.nodeType === 1);
      const first = String(nextNumber);
      Object.defineProperties(parent, {
        children: { value: items, configurable: true },
        getAttribute: { value: () => first, configurable: true },
      });
      nextNumber += items.length;
    }
    const root = { firstChild: null, childNodes: [textNode(EDGE), ...group, textNode(EDGE)] };
    const input = { nodeType: 1, cloneNode: () => root };
    texts.push(service.turndown(input as unknown as TurndownService.Node).slice(1, -1));
  }
  return joinTexts(texts);
}

/**
 * Make a Turndown service read wide elements in groups. Turndown asks for the
 * rule of an element just before it reads the children, so that is the place
 * to give it one text node in their place.
 */
export function readWideElementsInGroups(service: TurndownService): TurndownService {
  const { rules } = service;
  const forNode = rules.forNode.bind(rules);
  rules.forNode = (node) => {
    const rule = forNode(node);
    const element = node as unknown as DomNode;
    if (element.childNodes.length >= WIDE_CHILDREN) {
      const text = textNode(convertChildren(service, element));
      Object.defineProperty(element, 'childNodes', { value: [text] });
    }
    return rule;
  };
  return service;
}
