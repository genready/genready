/**
 * Which images of a page have the text alternative that they need. The scan and
 * the check of a finding both use this, so they give the same answer.
 *
 * HTML and WCAG 1.1.1 ask for an empty alt on a decorative image, so that is not
 * a fault. It is one when the image is the only content of a link or a button:
 * then nothing says where the link goes or what the button does.
 */
import type { CheerioAPI } from 'cheerio';
import { hasChildren, isTag, isText, type AnyNode, type Element } from 'domhandler';

export interface ImageAltCoverage {
  total: number;
  handled: number;
  /** 0-100, not rounded. A page without images has nothing to fix: 100. */
  percent: number;
}

/** A link or a button, with what the walk has found in it so far. */
interface Control {
  hasName: boolean;
  /** Images with an empty alt. They are at fault if nothing gives a name. */
  emptyAlts: number;
  /** The control around this one. The name of this one is a part of its name. */
  outer: Control | null;
}

/** What these hold is not on the page that a visitor sees, so it names no link. */
const NOT_SHOWN = new Set(['script', 'style', 'noscript', 'template']);

const isFilled = (value: string | undefined): boolean => !!value?.trim();

function hasRole(el: Element, ...roles: string[]): boolean {
  const own = el.attribs.role?.toLowerCase().split(/\s+/) ?? [];
  return roles.some((role) => own.includes(role));
}

function isControl(el: Element): boolean {
  if (el.name === 'button' || (el.name === 'a' && el.attribs.href !== undefined)) return true;
  return hasRole(el, 'link', 'button');
}

function giveName(control: Control | null): void {
  for (let c = control; c && !c.hasName; c = c.outer) c.hasName = true;
}

/** An image with an alt attribute, also an empty one, does not use its title. */
const titleOf = ({ name, attribs }: Element): string | undefined =>
  name === 'img' && attribs.alt !== undefined ? undefined : attribs.title;

const isAriaHidden = (el: Element): boolean =>
  el.attribs['aria-hidden']?.trim().toLowerCase() === 'true';

const root = ($: CheerioAPI): AnyNode => $.root()[0] as unknown as AnyNode;

/**
 * The ids that an aria-labelledby can point to: those of the elements with a
 * name, which is a text or a label on them or in them. As in a browser, the
 * first element with an id has it, and an element that is hidden can still give
 * a name when an id points to it.
 */
function idsWithName($: CheerioAPI): Set<string> {
  const byId = new Map<string, Element>();
  const named = new Set<AnyNode>();
  const nodes: AnyNode[] = [root($)];
  while (nodes.length > 0) {
    const node = nodes.pop()!;
    let hasName = isText(node) && isFilled(node.data);
    if (isTag(node)) {
      if (NOT_SHOWN.has(node.name)) continue;
      const { id, alt } = node.attribs;
      if (id && !byId.has(id)) byId.set(id, node);
      hasName = [node.attribs['aria-label'], titleOf(node), node.name === 'img' ? alt : ''].some(
        isFilled,
      );
    }
    // The name is also one of the elements around it, up to a hidden one.
    for (let n: AnyNode | null = hasName ? node : null; n && !named.has(n); n = n.parent) {
      named.add(n);
      if (isTag(n) && isAriaHidden(n)) break;
    }
    // From the last to the first, so that they come off in the order of the page.
    if (hasChildren(node)) {
      for (let i = node.children.length - 1; i >= 0; i--) nodes.push(node.children[i]);
    }
  }
  return new Set([...byId].filter(([, el]) => named.has(el)).map(([id]) => id));
}

/** Reads the tree and does not change it. */
export function imageAltCoverage($: CheerioAPI): ImageAltCoverage {
  let total = 0;
  let faults = 0;
  const controls: Control[] = [];

  // Most pages have no aria-labelledby, so the ids are read when the first one needs them.
  let ids: Set<string> | null = null;
  const hasLabel = (el: Element): boolean => {
    if (isFilled(el.attribs['aria-label'])) return true;
    const pointsTo = el.attribs['aria-labelledby'] ?? '';
    if (!isFilled(pointsTo)) return false;
    const known = (ids ??= idsWithName($));
    return pointsTo.split(/\s+/).some((id) => known.has(id));
  };

  const readImage = (img: Element, control: Control | null) => {
    total += 1;
    const { alt } = img.attribs;
    if (isFilled(alt)) giveName(control);
    else if (hasLabel(img) || hasRole(img, 'presentation', 'none')) return;
    else if (alt === undefined) faults += 1;
    else if (control) control.emptyAlts += 1;
  };

  type Step = [node: AnyNode, control: Control | null, isHidden: boolean];
  const steps: Step[] = [[root($), null, false]];
  while (steps.length > 0) {
    const [node, outer, isInHidden] = steps.pop()!;
    let control = outer;
    let isHidden = isInHidden;
    if (isText(node)) {
      if (control && !control.hasName && isFilled(node.data)) giveName(control);
      continue;
    }
    if (isTag(node)) {
      isHidden ||= isAriaHidden(node);
      if (isHidden || NOT_SHOWN.has(node.name)) {
        control = null;
      } else {
        if (node.name !== 'img' && isControl(node)) {
          control = { hasName: false, emptyAlts: 0, outer };
          controls.push(control);
        }
        if (isFilled(titleOf(node)) || hasLabel(node)) giveName(control);
      }
      if (node.name === 'img') {
        if (isHidden) total += 1;
        else readImage(node, control);
        continue;
      }
    }
    if (hasChildren(node)) {
      for (const child of node.children) steps.push([child, control, isHidden]);
    }
  }

  for (const { hasName, emptyAlts } of controls) if (!hasName) faults += emptyAlts;
  const handled = total - faults;
  return { total, handled, percent: total === 0 ? 100 : (handled * 100) / total };
}
