// Badge colours for 0-100 readiness scores, shared by the sidebar lists.
export function getScoreColor(score: number): string {
  if (score >= 85) return 'text-emerald-600 bg-emerald-50';
  if (score >= 50) return 'text-amber-600 bg-amber-50';
  return 'text-red-600 bg-red-50';
}
