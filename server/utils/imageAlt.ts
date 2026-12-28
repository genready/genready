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

/** Reads the tree once and does not change it, so a link with thousands of images costs no more. */
export function imageAltCoverage($: CheerioAPI): ImageAltCoverage {
  let total = 0;
  let faults = 0;
  const controls: Control[] = [];

  const readImage = (img: Element, control: Control | null) => {
    total += 1;
    const { alt } = img.attribs;
    if (isFilled(alt) || isFilled(img.attribs['aria-label'])) giveName(control);
    else if (hasRole(img, 'presentation', 'none')) return;
    else if (alt === undefined) faults += 1;
    else if (control) control.emptyAlts += 1;
  };

  type Step = [node: AnyNode, control: Control | null, isHidden: boolean];
  const steps: Step[] = [[$.root()[0] as unknown as AnyNode, null, false]];
  while (steps.length > 0) {
    const [node, outer, isInHidden] = steps.pop()!;
    let control = outer;
    let isHidden = isInHidden;
    if (isText(node)) {
      if (control && !control.hasName && isFilled(node.data)) giveName(control);
      continue;
    }
    if (isTag(node)) {
      isHidden ||= node.attribs['aria-hidden']?.trim().toLowerCase() === 'true';
      if (node.name === 'img') {
        if (isHidden) total += 1;
        else readImage(node, control);
        continue;
      }
      if (isHidden || NOT_SHOWN.has(node.name)) {
        control = null;
      } else {
        if (isControl(node)) {
          control = { hasName: false, emptyAlts: 0, outer };
          controls.push(control);
          if (isFilled(node.attribs.title)) giveName(control);
        }
        if (isFilled(node.attribs['aria-label'])) giveName(control);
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
