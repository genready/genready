import type { MouseEvent } from 'react';

interface FocusableMain {
  hasAttribute(name: string): boolean;
  setAttribute(name: string, value: string): void;
  focus(): void;
}

interface MainLookup {
  querySelector(selector: 'main' | 'h1'): FocusableMain | null;
}

/**
 * Moves keyboard focus to the page's <main>, or to its <h1> on a page without
 * one. Pages do not share one layout, so this finds the target at click time
 * instead of relying on a fixed id.
 */
export function focusMain(event: Pick<MouseEvent, 'preventDefault'>, doc: MainLookup): boolean {
  const main = doc.querySelector('main') ?? doc.querySelector('h1');
  if (!main) return false;
  event.preventDefault();
  if (!main.hasAttribute('tabindex')) main.setAttribute('tabindex', '-1');
  main.focus();
  return true;
}

/** The first Tab stop on every page: skips the header and sidebar. Hidden until focused. */
export function SkipLink() {
  return (
    <a
      href="#main-content"
      onClick={(e) => focusMain(e, document)}
      className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[200] focus:rounded-md focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-slate-900 focus:shadow-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
    >
      Skip to content
    </a>
  );
}
