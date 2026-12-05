/**
 * Shared helpers for reading the text a page shows: used by the browser
 * renderer's visible text and by the worker's main-text and visible-text checks,
 * so they agree on what counts as page chrome and on how text is decoded.
 */
import { loadHtml } from './htmlDepth';

/**
 * Consent banners and dialogs: page chrome, not content. On a short page a
 * cookie banner alone can be a tenth of the visible text. Matching by name can
 * also catch real content (a baking site's cookie recipes), which only makes
 * the checks more lenient.
 */
export const CONSENT_AND_DIALOG_SELECTORS = [
  'dialog',
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[aria-modal="true"]',
  '[id*="cookie" i]',
  '[class*="cookie" i]',
  '[id*="consent" i]',
  '[class*="consent" i]',
  '[id*="gdpr" i]',
  '[class*="gdpr" i]',
];

/** Decodes every HTML entity in a run of text, named and numeric, the way a browser does. */
export function decodeHtmlEntities(text: string): string {
  return loadHtml(text, null, false).root().text();
}

/** Longest run of digits, dots and commas that page-text regexes see. Real numbers are far shorter. */
const MAX_NUMBER_RUN = 30;

/**
 * Cut every run of digits, dots and commas to MAX_NUMBER_RUN characters.
 * Number regexes in the statistics and density passes start at any digit, so
 * an attacker's 200k-digit run made each of them quadratic (audit run-3). With
 * short runs each start does bounded work. The cut regex itself is linear.
 */
export function capNumberRuns(text: string): string {
  return text.replace(/[\d.,]{31,}/g, (run) => run.slice(0, MAX_NUMBER_RUN));
}
