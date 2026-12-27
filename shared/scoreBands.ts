/**
 * The one scale for a 0-100 score: the Pass/Fair/Fail label, the ring colour
 * and the Crawlability sentence read it. Before this, the label (80/60/40) and
 * the ring (85/50) disagreed, so an 82 said "Pass" on an amber ring.
 */
export const PASS_SCORE = 85;
export const FAIR_SCORE = 50;

export type ScoreBand = 'pass' | 'fair' | 'fail';

/** Bands the rounded score, so the colour always matches the number shown. */
export function scoreBand(score: number): ScoreBand {
  const shown = Math.round(score);
  if (shown >= PASS_SCORE) return 'pass';
  if (shown >= FAIR_SCORE) return 'fair';
  return 'fail';
}

const CRAWLABILITY_SUMMARY: Record<ScoreBand, string> = {
  pass: 'Pass. We found no serious access problem on this page.',
  fair: 'Fair. We found some access problems on this page. Fix the failed checks below.',
  fail: 'Fail. We found serious access problems on this page. Fix the failed checks below.',
};

/** The sentence under the Crawlability ring, stored on each new report.
 *  Old reports keep the sentence they were stored with: the client cannot
 *  recompute it, because a failed analysis stores its own error sentence. */
export function crawlabilitySummary(score: number): string {
  return CRAWLABILITY_SUMMARY[scoreBand(score)];
}
