// Badge colours for 0-100 readiness scores, shared by the sidebar lists.
// -700 text on a -50 tint: the -600 shades fall under WCAG AA (score-color.test.ts).
// Same bands as the Pass/Fair/Fail label (shared/scoreBands.ts).
import { scoreBand, type ScoreBand } from '@shared/scoreBands';

const SCORE_COLOR: Record<ScoreBand, string> = {
  pass: 'text-emerald-700 bg-emerald-50',
  fair: 'text-amber-700 bg-amber-50',
  fail: 'text-red-700 bg-red-50',
};

export function getScoreColor(score: number): string {
  return SCORE_COLOR[scoreBand(score)];
}
