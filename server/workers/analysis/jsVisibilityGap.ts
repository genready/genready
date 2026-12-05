/**
 * SPA framework detection + JS visibility gap calculation.
 *
 * Detects whether the page uses a JavaScript framework (Next.js, React, Vue, Angular, etc.)
 * and calculates the "visibility gap" — how much content AI bots miss because it
 * requires JavaScript to render.
 */

import {
  CONTENT_REPLACED_MIN_GAP_PERCENT,
  CONTENT_REPLACED_MIN_HIDDEN_PERCENT,
  CONTENT_REPLACED_MIN_RAW_WORDS,
  SUBSTANTIAL_WORD_COUNT,
} from './config';
import type { HiddenRawText, VisibleTextGap } from './visibleTextGap';
import { firstOpenTags } from './htmlStrip';

export interface FrameworkDetection {
  hasSPAMarkers: boolean;
  detectedFramework: string | null;
}

export interface JsVisibilityGap {
  /** Words Fast Crawlers get: the visible words that are in the raw HTML. */
  staticWordCount: number;
  /** Words Deep Crawlers get: all the words a visitor sees on the rendered page. */
  renderedWordCount: number | null;
  /** `visibleTextMissingPercent`; `extractorMissingPercent` only when the visible text could not be measured. */
  missingPercent: number | null;
  /** Gap between the article extractor's word counts for the raw and the rendered page. */
  extractorMissingPercent: number | null;
  /** Share of the rendered page's visible text that is missing from the raw HTML. */
  visibleTextMissingPercent: number | null;
  severity: 'low' | 'medium' | 'critical' | 'unknown';
  staticSnippet: string;
  renderedWithBrowser: boolean;
  browserRenderError?: string;
  playwrightDisabled: boolean;
  detectedFramework: string | null;
  rawStaticWordCount: number | null;
  rawRenderedWordCount: number | null;
  pageType: string | null;
  /**
   * Set when the page replaces its content with JavaScript: crawlers without
   * JavaScript read `hiddenWords` of the raw HTML's `rawWords` main-text words
   * that visitors never see, and miss most of what visitors do see.
   */
  contentReplaced?: { rawWords: number; hiddenWords: number } | null;
}

/**
 * Detect SPA/JS framework markers in the raw HTML.
 */
export function detectFramework(staticHtml: string): FrameworkDetection {
  const h = staticHtml;
  // Next.js: classic markers + modern RSC/Turbopack (_next/static/chunks/ paths)
  const hasNextJs =
    h.includes('__NEXT_DATA__') ||
    h.includes('id="__next"') ||
    h.includes("id='__next'") ||
    /_next\/static\/chunks\//i.test(h) ||
    h.includes('next-size-adjust');
  const hasReact =
    h.includes('data-reactroot') || h.includes('id="root"') || h.includes("id='root'");
  const hasVue =
    h.includes('id="__nuxt"') ||
    h.includes("id='__nuxt'") ||
    h.includes('id="app"') ||
    h.includes("id='app'") ||
    h.includes('data-v-app');
  const hasAngular = h.includes('ng-version=');
  const hasSvelte = h.includes('__svelte') || h.includes('data-sveltekit');
  const hasAstro =
    h.includes('astro-island') || h.includes('client:load') || h.includes('client:visible');
  const hasRemix = h.includes('__remix') || h.includes('data-remix-run');
  const hasWebpack = h.includes('__webpack_require__') || h.includes('webpackChunkName');
  const hasBundleOrChunk = /src=["'][^"']*(?:chunk|bundle)\.js["']/i.test(h);
  // A <noscript> whose first 300 characters ask for JavaScript. Only the first
  // 50 tags are read: a page of '<noscript' openers made the old regex slow (audit run-3).
  const hasNoscript = firstOpenTags(h, 'noscript', 50).some(([, after]) =>
    NOSCRIPT_ASKS_FOR_JS.test(h.slice(after, after + 330)),
  );
  const hasSPAMarkers =
    hasNextJs ||
    hasReact ||
    hasVue ||
    hasAngular ||
    hasSvelte ||
    hasAstro ||
    hasRemix ||
    hasWebpack ||
    hasBundleOrChunk ||
    hasNoscript;
  const detectedFramework: string | null = hasNextJs
    ? 'Next.js'
    : hasAngular
      ? 'Angular'
      : hasSvelte
        ? 'SvelteKit'
        : hasRemix
          ? 'Remix'
          : hasAstro
            ? 'Astro'
            : hasVue
              ? 'Vue/Nuxt'
              : hasReact
                ? 'React'
                : hasWebpack
                  ? 'a JavaScript framework'
                  : hasBundleOrChunk
                    ? 'a JavaScript framework'
                    : hasNoscript
                      ? 'a JavaScript framework'
                      : null;
  return { hasSPAMarkers, detectedFramework };
}

const NOSCRIPT_ASKS_FOR_JS =
  /^[\s\S]{0,300}?(?:enable javascript|javascript is required|javascript to run)/i;
const SCRIPT_TAG = /<script\b[^<>]*>/gi;
const SCRIPT_TYPE = /\btype\s*=\s*["']?([^"'\s>]+)/i;

/** A <script> that runs code: no type, or a JavaScript or module type. JSON-LD and other data blocks don't run. */
function isCodeScript(tag: string): boolean {
  const type = SCRIPT_TYPE.exec(tag)?.[1]?.toLowerCase();
  return !type || type === 'module' || type.includes('javascript') || type.includes('ecmascript');
}

/**
 * A page that ships almost no text but runs JavaScript is probably built in the
 * browser, whatever it is built with. detectFramework only knows the markers of
 * popular frameworks; this catches the rest (custom app roots, Flutter, no-code
 * builders, in-house bundles), so they get rendered instead of failing as empty.
 */
export function looksLikeJsShell(staticHtml: string, rawWordCount: number): boolean {
  if (rawWordCount >= SUBSTANTIAL_WORD_COUNT) return false;
  return (staticHtml.match(SCRIPT_TAG) ?? []).some(isCodeScript);
}

/**
 * Calculate the JS visibility gap — difference between what bots see (static HTML)
 * and what browsers see (rendered HTML).
 *
 * The gap and both word counts come from the visible text (see
 * visibleTextGap.ts): the words a visitor sees on the rendered page, and the
 * share of them that exists in the raw HTML. Fast Crawlers can never see more
 * than Deep Crawlers that way, and the counts always match the percent.
 *
 * The article extractor's word counts are kept as `extractorMissingPercent`
 * but decide nothing unless the visible text could not be measured. The
 * extractor guesses where the main content is, and its guess differs between
 * the raw and the rendered page: it read 117 rendered words against 979 raw
 * ones (aibusinesssummit.com), and a 52% gap on a page the render added 8
 * words to (laseo.co).
 */
export function calculateJsVisibilityGap(opts: {
  isJavascriptRendered: boolean;
  staticReadabilityWordCount: number;
  renderedReadabilityWordCount: number;
  renderedWordCount: number | null;
  renderedWithBrowser: boolean;
  browserRenderError?: string;
  rawStaticSnippet: string;
  detectedFramework: string | null;
  rawStaticWordCount?: number | null;
  rawRenderedWordCount?: number | null;
  pageType?: string | null;
  visibleTextGap?: VisibleTextGap | null;
  hiddenRawText?: HiddenRawText | null;
}): JsVisibilityGap | null {
  const {
    isJavascriptRendered,
    staticReadabilityWordCount,
    renderedReadabilityWordCount,
    renderedWordCount,
    renderedWithBrowser,
    browserRenderError,
    rawStaticSnippet,
    detectedFramework,
    rawStaticWordCount = null,
    rawRenderedWordCount = null,
    pageType = null,
    visibleTextGap = null,
    hiddenRawText = null,
  } = opts;

  if (!isJavascriptRendered) return null;

  if (renderedWordCount === null) {
    // Playwright not enabled or had an error
    const isActuallyDisabled = browserRenderError === 'PLAYWRIGHT_DISABLED';
    return {
      staticWordCount: staticReadabilityWordCount,
      renderedWordCount: null,
      missingPercent: null,
      extractorMissingPercent: null,
      visibleTextMissingPercent: null,
      severity: 'unknown' as const,
      staticSnippet: rawStaticSnippet.slice(0, 300),
      renderedWithBrowser: false,
      browserRenderError: browserRenderError ?? 'Headless rendering not enabled',
      playwrightDisabled: isActuallyDisabled,
      detectedFramework,
      rawStaticWordCount,
      rawRenderedWordCount,
      pageType,
    };
  }

  const extractorMissingPct =
    renderedReadabilityWordCount > 0
      ? Math.round(Math.max(0, 1 - staticReadabilityWordCount / renderedReadabilityWordCount) * 100)
      : 0;
  const visibleTextMissingPct = visibleTextGap?.missingPercent ?? null;
  const missingPct = visibleTextGap ? visibleTextGap.missingPercent : extractorMissingPct;
  const effectiveStatic = visibleTextGap
    ? visibleTextGap.visibleWords - visibleTextGap.missingWords
    : staticReadabilityWordCount;
  const effectiveRendered = visibleTextGap
    ? visibleTextGap.visibleWords
    : renderedReadabilityWordCount;
  const severity: 'low' | 'medium' | 'critical' =
    missingPct >= 70 ? 'critical' : missingPct >= 30 ? 'medium' : 'low';
  const contentReplaced =
    visibleTextGap &&
    hiddenRawText &&
    visibleTextGap.missingPercent >= CONTENT_REPLACED_MIN_GAP_PERCENT &&
    hiddenRawText.rawWords >= CONTENT_REPLACED_MIN_RAW_WORDS &&
    hiddenRawText.hiddenPercent >= CONTENT_REPLACED_MIN_HIDDEN_PERCENT
      ? { rawWords: hiddenRawText.rawWords, hiddenWords: hiddenRawText.hiddenWords }
      : null;

  return {
    staticWordCount: effectiveStatic,
    renderedWordCount: effectiveRendered,
    missingPercent: missingPct,
    extractorMissingPercent: extractorMissingPct,
    visibleTextMissingPercent: visibleTextMissingPct,
    severity,
    staticSnippet: rawStaticSnippet.slice(0, 300),
    renderedWithBrowser,
    browserRenderError,
    playwrightDisabled: false,
    detectedFramework,
    rawStaticWordCount,
    rawRenderedWordCount,
    pageType,
    contentReplaced,
  };
}
