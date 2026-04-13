// Heuristics for deciding whether a static HTML response is an empty SPA
// shell that needs JavaScript rendering to produce meaningful content.
//
// These signals are intentionally conservative — we'd rather miss an SPA than
// waste browser budget on a site that already serves usable HTML.

const SPA_ROOT_SELECTORS = [
  /<div[^>]*\bid\s*=\s*["']root["'][^>]*>\s*<\/div>/i,
  /<div[^>]*\bid\s*=\s*["']app["'][^>]*>\s*<\/div>/i,
  /<div[^>]*\bid\s*=\s*["']__next["'][^>]*>/i,
  /<div[^>]*\bid\s*=\s*["']__nuxt["'][^>]*>/i,
  /<div[^>]*\bid\s*=\s*["']svelte["'][^>]*>/i,
];

const FRAMEWORK_FINGERPRINTS = [
  /window\.__NEXT_DATA__/i,
  /window\.__NUXT__/i,
  /data-reactroot/i,
  /ng-version\s*=/i,
];

/**
 * Count standalone anchor tags. A static HTML page that's serving real
 * content will typically have at least a handful of `<a href>` elements;
 * empty SPA shells usually have zero.
 */
function countAnchors(html: string): number {
  const matches = html.match(/<a\b[^>]*\bhref\s*=/gi);
  return matches ? matches.length : 0;
}

function hasSpaRootShell(html: string): boolean {
  return SPA_ROOT_SELECTORS.some((re) => re.test(html));
}

function hasFrameworkFingerprint(html: string): boolean {
  return FRAMEWORK_FINGERPRINTS.some((re) => re.test(html));
}

export interface SpaDetectionResult {
  likelySpa: boolean;
  reason: string;
  anchorCount: number;
}

export function detectSpaShell(html: string): SpaDetectionResult {
  const anchorCount = countAnchors(html);

  // Empty shell: explicit root selector + almost no anchors.
  if (hasSpaRootShell(html) && anchorCount <= 2) {
    return { likelySpa: true, reason: 'empty-root-shell', anchorCount };
  }

  // Framework fingerprint + very few anchors (likely hydrated from JSON).
  if (hasFrameworkFingerprint(html) && anchorCount < 3) {
    return { likelySpa: true, reason: 'framework-fingerprint', anchorCount };
  }

  return { likelySpa: false, reason: 'ok', anchorCount };
}
