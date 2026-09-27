// Badge colours for 0-100 readiness scores, shared by the sidebar lists.
// -700 text on a -50 tint: the -600 shades fall under WCAG AA (score-color.test.ts).
export function getScoreColor(score: number): string {
  if (score >= 85) return 'text-emerald-700 bg-emerald-50';
  if (score >= 50) return 'text-amber-700 bg-amber-50';
  return 'text-red-700 bg-red-50';
}
