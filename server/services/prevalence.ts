import type { Confidence, Prevalence } from '@shared/sections';

const Z_95 = 1.959963985;
const CONFIDENCE_HIGH_MAX_WIDTH = 0.25;
const CONFIDENCE_MEDIUM_MAX_WIDTH = 0.45;

/**
 * Wilson score interval. Chosen over the normal approximation because the
 * latter collapses to zero width at p = 0 or p = 1, which would stamp total
 * certainty on three unanimous samples.
 */
export function wilsonInterval(k: number, n: number): { lower: number; upper: number } {
  if (n <= 0) return { lower: 0, upper: 1 };
  const p = k / n;
  const z2 = Z_95 * Z_95;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const margin = (Z_95 / denom) * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n));
  // At the unanimous extremes (k = 0 or k = n) the interval is analytically
  // exact at 0 or 1 respectively (center +/- margin telescopes to denom/denom).
  // Floating-point rounding in the division/sqrt steps above can land a hair
  // to either side of that boundary, so pin it explicitly rather than relying
  // on Math.max/Math.min to catch only the rounding direction that overshoots.
  return {
    lower: k === 0 ? 0 : Math.max(0, center - margin),
    upper: k === n ? 1 : Math.min(1, center + margin),
  };
}

export function estimatePrevalence(
  flagged: number,
  sampled: number,
  sectionSize: number,
  partial = false,
): Prevalence {
  const base = { sampled, flagged, sectionSize };

  if (sampled <= 0) {
    return { estimatedCount: 0, lowerCount: 0, upperCount: 0, confidence: 'low', ...base };
  }

  // A fully sampled section, or a targeted analysis whose sectionSize reflects
  // only the URLs handed in, reports what was actually seen.
  if (partial || sampled >= sectionSize) {
    return {
      estimatedCount: flagged,
      lowerCount: flagged,
      upperCount: flagged,
      confidence: 'exact',
      ...base,
    };
  }

  const { lower, upper } = wilsonInterval(flagged, sampled);
  const width = upper - lower;
  const confidence: Confidence =
    width <= CONFIDENCE_HIGH_MAX_WIDTH
      ? 'high'
      : width <= CONFIDENCE_MEDIUM_MAX_WIDTH
        ? 'medium'
        : 'low';

  return {
    estimatedCount: Math.round((flagged / sampled) * sectionSize),
    lowerCount: Math.round(lower * sectionSize),
    upperCount: Math.round(upper * sectionSize),
    confidence,
    ...base,
  };
}
