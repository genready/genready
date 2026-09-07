/**
 * Content Repetition scoring math.
 *
 * Shared by the scoring engine (client + server) and the API/summary layers.
 * Pure functions only - signal *extraction* lives in
 * server/services/textRepetitionService.ts.
 *
 * Two signals feed the metric:
 *
 *  1. Vocabulary diversity - how much new wording the page brings as it goes.
 *     Measured with MATTR (moving-average type-token ratio) over a fixed
 *     100-token window. A plain type-token ratio (unique words / total words)
 *     cannot be used directly: it falls off sharply with document length
 *     (r = -0.81 against log word count on our own report corpus), so any
 *     fixed threshold would pass every thin page and fail every long article.
 *     MATTR is length-invariant (r = 0.10 on the same corpus).
 *
 *  2. Duplicate text - sentences repeated near-verbatim on the page. This is a
 *     high-precision, low-recall signal (zero for ~90% of real pages), so it is
 *     applied as a penalty on top of the diversity score rather than averaged
 *     with it. Averaging would hand nearly every page a free 10 on 70% of the
 *     metric's weight.
 */

export interface UniquenessSignals {
  /** Plain type-token ratio, 0..1 (uniqueTokens / totalTokens). Length-biased - display only. */
  ttr?: number;
  uniqueTokens?: number;
  totalTokens?: number;
  /** Moving-average type-token ratio, 0..1. Null when the page is shorter than one window. */
  mattr?: number | null;
  mattrWindow?: number;
  /** Set when there is too little text for any diversity read to be meaningful. */
  insufficientText?: boolean;
}

export interface DuplicateSignals {
  /** Share of sentences that merely restate another sentence on the page, 0..100. */
  duplicatePct?: number;
  totalSentences?: number;
  duplicateSentences?: number;
  pairs?: { sentenceA: string; sentenceB: string; similarity: number }[];
  error?: string;
}

/** Below this many words, no diversity measure carries signal. */
export const MIN_TOKENS_FOR_DIVERSITY = 40;
/**
 * Below this many words the measurement is real but noisy, so the score is
 * blended toward neutral in proportion to how much text there was to read.
 * This also keeps the metric continuous across MIN_TOKENS_FOR_DIVERSITY.
 */
export const FULL_CONFIDENCE_TOKENS = 150;
/** MATTR needs at least a full window; shorter pages fall back to length-corrected TTR. */
export const MATTR_WINDOW = 100;

/**
 * Expected type-token ratio for a document of n words, fitted as ttr = K * n^-a
 * (Heaps' law form) over 156 distinct URLs from our own analysed-page corpus.
 * Used to length-correct a plain TTR when MATTR is unavailable.
 *
 * Fitted on the current tokenizer. Reports written before punctuation stripping
 * recorded slightly higher unique-word counts, so this path reads a few percent
 * generous on them - acceptable for historical reports, which is all it serves.
 */
const EXPECTED_TTR_K = 1.708;
const EXPECTED_TTR_EXPONENT = -0.2023;

export function expectedTtr(totalTokens: number): number {
  if (totalTokens < 1) return 1;
  return Math.min(1, EXPECTED_TTR_K * Math.pow(totalTokens, EXPECTED_TTR_EXPONENT));
}

/**
 * A page's TTR relative to what a page of its length normally scores.
 * 1.0 = typical, >1 = richer vocabulary than its length predicts, <1 = poorer.
 */
export function relativeTtr(uniqueTokens: number, totalTokens: number): number | null {
  if (!totalTokens || totalTokens < 1 || !uniqueTokens) return null;
  const expected = expectedTtr(totalTokens);
  if (expected <= 0) return null;
  return uniqueTokens / totalTokens / expected;
}

function interpolate(value: number, points: [number, number][]): number {
  if (value <= points[0][0]) return points[0][1];
  const last = points[points.length - 1];
  if (value >= last[0]) return last[1];
  for (let i = 0; i < points.length - 1; i++) {
    const [x0, y0] = points[i];
    const [x1, y1] = points[i + 1];
    if (value >= x0 && value <= x1) {
      return y0 + ((value - x0) / (x1 - x0)) * (y1 - y0);
    }
  }
  return last[1];
}

/**
 * MATTR -> 0..10. Breakpoints are anchored to the observed distribution of
 * analysed pages (p10 = 0.58, median = 0.70, p90 = 0.79), so a typical page
 * lands around 7 and templated/boilerplate pages fall below 4.
 */
const MATTR_CURVE: [number, number][] = [
  [45, 1],
  [55, 3],
  [62, 5],
  [70, 7],
  [78, 9],
  [85, 10],
];

/**
 * Length-corrected TTR ratio -> 0..10, anchored to the same corpus
 * (p10 = 0.88, median = 1.02, p90 = 1.16) so both paths score alike.
 */
const RELATIVE_TTR_CURVE: [number, number][] = [
  [0.75, 1],
  [0.87, 3],
  [0.94, 5],
  [1.02, 7],
  [1.14, 9],
  [1.3, 10],
];

/** Vocabulary diversity score, 0..10. Returns 5 (neutral) when the page is too short to judge. */
export function scoreVocabularyDiversity(us: UniquenessSignals | undefined | null): number {
  if (!us) return 5;

  const totalTokens = us.totalTokens ?? 0;
  const uniqueTokens = us.uniqueTokens ?? 0;
  if (us.insufficientText || totalTokens < MIN_TOKENS_FOR_DIVERSITY) return 5;

  const raw = (() => {
    if (typeof us.mattr === 'number' && us.mattr > 0) {
      return interpolate(us.mattr * 100, MATTR_CURVE);
    }
    // No MATTR: either a page shorter than one window, or a report produced
    // before MATTR existed. Score the length-corrected TTR instead, recomputed
    // from the token counts rather than the stored `ttr` field, whose meaning
    // changed when this metric was rebuilt.
    const ratio = relativeTtr(uniqueTokens, totalTokens);
    return ratio == null ? 5 : interpolate(ratio, RELATIVE_TTR_CURVE);
  })();

  return clamp(shrinkTowardNeutral(raw, totalTokens));
}

/**
 * Pull a score from a short page toward neutral. On 40 words the estimate is
 * mostly noise and the score says nothing; by FULL_CONFIDENCE_TOKENS it stands
 * on its own.
 */
function shrinkTowardNeutral(score: number, totalTokens: number): number {
  if (totalTokens >= FULL_CONFIDENCE_TOKENS) return score;
  const confidence = Math.max(
    0,
    Math.min(
      1,
      (totalTokens - MIN_TOKENS_FOR_DIVERSITY) /
        (FULL_CONFIDENCE_TOKENS - MIN_TOKENS_FOR_DIVERSITY),
    ),
  );
  return 5 + confidence * (score - 5);
}

/**
 * Penalty for near-verbatim repeated sentences: none at 0%, -1 at 10% of
 * sentences repeated, capped at -4 so duplication alone cannot zero the metric.
 */
export function duplicatePenalty(duplicatePct: number): number {
  if (!Number.isFinite(duplicatePct) || duplicatePct <= 0) return 0;
  return Math.min(4, duplicatePct / 10);
}

function clamp(score: number): number {
  return Math.max(1, Math.min(10, score));
}

/** Final Content Repetition score, 0..10. */
export function scoreContentRepetition(
  us: UniquenessSignals | undefined | null,
  dup: DuplicateSignals | undefined | null,
): number {
  const base = scoreVocabularyDiversity(us);
  const pct = dup && !dup.error ? (dup.duplicatePct ?? 0) : 0;
  return clamp(base - duplicatePenalty(pct));
}

/** Plain unique-word share as a percentage - the number shown in the report. */
export function uniqueWordPct(us: UniquenessSignals | undefined | null): number | null {
  if (!us?.totalTokens || !us.uniqueTokens) return null;
  return (us.uniqueTokens / us.totalTokens) * 100;
}

/** Diversity as a percentage on the scale the score actually uses. */
export function diversityPct(us: UniquenessSignals | undefined | null): number | null {
  if (!us) return null;
  if (typeof us.mattr === 'number' && us.mattr > 0) return us.mattr * 100;
  return uniqueWordPct(us);
}

/** True when the page was long enough to measure diversity the length-invariant way. */
export function hasMattr(us: UniquenessSignals | undefined | null): boolean {
  return typeof us?.mattr === 'number' && us.mattr > 0;
}

/**
 * The diversity number together with a name for what it measures, so the report,
 * the checklist and the API never describe the score with the wrong words.
 */
export function describeDiversity(
  us: UniquenessSignals | undefined | null,
): { pct: number; label: string } | null {
  const pct = diversityPct(us);
  if (pct == null) return null;
  return { pct, label: hasMattr(us) ? 'varied wording' : 'unique words' };
}

/** Score at or above which the report card shows a pass badge. */
export const PASS_SCORE = 8;
/** Score below which the report card shows a fail badge. */
export const FAIL_SCORE = 4;

export interface DiversityBands {
  /**
   * Diversity percentage below which this page reads as a fail, always within
   * 0-100. Zero means the page cannot fail on wording alone; 100 means nothing
   * it could do to its wording would lift it out of a fail.
   */
  failBelow: number;
  /** Where a pass begins, or null when no amount of varied wording reaches one. */
  passAbove: number | null;
}

/**
 * The diversity percentages at which THIS page crosses fail and pass, found by
 * inverting the real scorer rather than by copying its curve.
 *
 * The bands move with page length (short pages are pulled toward neutral) and
 * with the duplicate penalty, so a fixed red/amber/green split would describe
 * the wrong thresholds for most pages - which is precisely the fault this
 * metric was rebuilt to remove. Deriving them from scoreContentRepetition means
 * the bar and the badge cannot disagree.
 */
export function diversityBands(
  us: UniquenessSignals | undefined | null,
  dup: DuplicateSignals | undefined | null,
): DiversityBands {
  if (!us?.totalTokens) return { failBelow: 0, passAbove: null };

  const usesMattr = hasMattr(us);
  const scoreAt = (pct: number): number => {
    // Both probes are nudged off zero: a mattr of exactly 0 reads as "no MATTR
    // recorded" and a uniqueTokens of 0 reads as "no counts", and either would
    // silently divert the probe down a different scoring path than the page
    // actually uses.
    const probe: UniquenessSignals = usesMattr
      ? { ...us, mattr: Math.max(0.0001, pct / 100) }
      : {
          ...us,
          uniqueTokens: Math.max(1, Math.round((pct / 100) * (us.totalTokens ?? 0))),
        };
    return scoreContentRepetition(probe, dup);
  };

  // The score rises monotonically with diversity, so a bisection finds the
  // crossing. Returns 0 when the target is met even at the bottom of the range
  // and 100 when it is met nowhere, so both edges stay drawable.
  const crossing = (target: number): number => {
    if (scoreAt(0) >= target) return 0;
    if (scoreAt(100) < target) return 100;
    let lo = 0;
    let hi = 100;
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      if (scoreAt(mid) >= target) hi = mid;
      else lo = mid;
    }
    return hi;
  };

  const passAbove = scoreAt(100) >= PASS_SCORE ? crossing(PASS_SCORE) : null;
  return { failBelow: crossing(FAIL_SCORE), passAbove };
}
