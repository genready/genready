// Heuristics for deciding whether a static HTML response is an empty SPA
// shell that needs JavaScript rendering to produce meaningful content.
//
// These signals are intentionally conservative — we'd rather miss an SPA than
// waste browser budget on a site that already serves usable HTML.

// Roots that count only when empty, and roots that count as they are. Each
// <div> tag is read on its own: one regex with two [^>]* runs around the id
// was quadratic on a hostile page (security audit run-3).
const EMPTY_ROOT_IDS = /\bid\s*=\s*["'](?:root|app)["']/i;
const ROOT_IDS = /\bid\s*=\s*["'](?:__next|__nuxt|svelte)["']/i;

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
  const matches = html.match(/<a\b[^<>]*\bhref\s*=/gi);
  return matches ? matches.length : 0;
}

function hasSpaRootShell(html: string): boolean {
  for (const m of html.matchAll(/<div\b[^<>]*>/gi)) {
    if (ROOT_IDS.test(m[0])) return true;
    const after = m.index + m[0].length;
    if (EMPTY_ROOT_IDS.test(m[0]) && /^\s*<\/div>/i.test(html.slice(after, after + 200)))
      return true;
  }
  return false;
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
