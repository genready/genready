/**
 * SPA framework detection + JS visibility gap calculation.
 *
 * Detects whether the page uses a JavaScript framework (Next.js, React, Vue, Angular, etc.)
 * and calculates the "visibility gap" — how much content AI bots miss because it
 * requires JavaScript to render.
 */

export interface FrameworkDetection {
  hasSPAMarkers: boolean;
  detectedFramework: string | null;
}

export interface JsVisibilityGap {
  staticWordCount: number;
  renderedWordCount: number | null;
  missingPercent: number | null;
  severity: 'low' | 'medium' | 'critical' | 'unknown';
  staticSnippet: string;
  renderedWithBrowser: boolean;
  browserRenderError?: string;
  playwrightDisabled: boolean;
  detectedFramework: string | null;
  rawStaticWordCount: number | null;
  rawRenderedWordCount: number | null;
  pageType: string | null;
}

/**
 * Detect SPA/JS framework markers in the raw HTML.
 */
export function detectFramework(staticHtml: string): FrameworkDetection {
  const h = staticHtml;
  // Next.js: classic markers + modern RSC/Turbopack (_next/static/chunks/ paths)
  const hasNextJs    = h.includes('__NEXT_DATA__') || h.includes('id="__next"') || h.includes("id='__next'")
    || /_next\/static\/chunks\//i.test(h) || h.includes('next-size-adjust');
  const hasReact     = h.includes('data-reactroot') || h.includes('id="root"') || h.includes("id='root'");
  const hasVue       = h.includes('id="__nuxt"') || h.includes("id='__nuxt'") || h.includes('id="app"') || h.includes("id='app'") || h.includes('data-v-app');
  const hasAngular   = h.includes('ng-version=');
  const hasSvelte    = h.includes('__svelte') || h.includes('data-sveltekit');
  const hasAstro     = h.includes('astro-island') || h.includes('client:load') || h.includes('client:visible');
  const hasRemix     = h.includes('__remix') || h.includes('data-remix-run');
  const hasWebpack   = h.includes('__webpack_require__') || h.includes('webpackChunkName');
  const hasBundleOrChunk = /src=["'][^"']*(?:chunk|bundle)\.js["']/i.test(h);
  const hasNoscript  = /<noscript[^>]*>[\s\S]{0,300}(?:enable javascript|javascript is required|javascript to run)/i.test(h);
  const hasSPAMarkers = hasNextJs || hasReact || hasVue || hasAngular || hasSvelte || hasAstro || hasRemix || hasWebpack || hasBundleOrChunk || hasNoscript;
  const detectedFramework: string | null = hasNextJs ? 'Next.js'
    : hasAngular ? 'Angular'
    : hasSvelte ? 'SvelteKit'
    : hasRemix ? 'Remix'
    : hasAstro ? 'Astro'
    : hasVue ? 'Vue/Nuxt'
    : hasReact ? 'React'
    : hasWebpack ? 'a JavaScript framework'
    : hasBundleOrChunk ? 'a JavaScript framework'
    : hasNoscript ? 'a JavaScript framework'
    : null;
  return { hasSPAMarkers, detectedFramework };
}

/**
 * Calculate the JS visibility gap — difference between what bots see (static HTML)
 * and what browsers see (rendered HTML).
 *
 * Uses Readability-extracted word counts (main content only) for a meaningful comparison.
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
  } = opts;

  if (!isJavascriptRendered) return null;

  if (renderedWordCount === null) {
    // Playwright not enabled or had an error
    const isActuallyDisabled = browserRenderError === 'PLAYWRIGHT_DISABLED';
    return {
      staticWordCount: staticReadabilityWordCount,
      renderedWordCount: null,
      missingPercent: null,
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

  const effectiveRendered = renderedReadabilityWordCount;
  const effectiveStatic = staticReadabilityWordCount;
  const missingPct = effectiveRendered > 0
    ? Math.round(Math.max(0, 1 - effectiveStatic / effectiveRendered) * 100)
    : 0;
  const severity: 'low' | 'medium' | 'critical' =
    missingPct >= 70 ? 'critical' : missingPct >= 30 ? 'medium' : 'low';

  return {
    staticWordCount: effectiveStatic,
    renderedWordCount: effectiveRendered,
    missingPercent: missingPct,
    severity,
    staticSnippet: rawStaticSnippet.slice(0, 300),
    renderedWithBrowser,
    browserRenderError,
    playwrightDisabled: false,
    detectedFramework,
    rawStaticWordCount,
    rawRenderedWordCount,
    pageType,
  };
}
