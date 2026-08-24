// Moved verbatim from server/services/sectionSampler.ts so the client can
// compute the same allocation the server would apply, instead of guessing
// at it independently. Re-exported from sectionSampler.ts for existing
// server call sites.

export interface BudgetRequest {
  signature: string;
  totalPages: number;
  requested: number;
  typeWeight: number;
}

export function allocateBudget(
  requests: BudgetRequest[],
  planCap: number,
): { allocated: Map<string, number>; dropped: string[] } {
  const allocated = new Map<string, number>();
  // Nothing was asked for: genuinely nothing to do, not a funding failure.
  if (requests.length === 0) return { allocated, dropped: [] };
  // Something was asked for but the budget is zero (or negative): every
  // request is unfundable. Report them as dropped rather than silently
  // returning an empty list - consistent with the over-cap branch below,
  // which also names what it drops instead of letting it vanish.
  if (planCap <= 0) return { allocated, dropped: requests.map((r) => r.signature) };

  const dropped: string[] = [];
  let kept = requests;
  if (requests.length > planCap) {
    const ranked = [...requests].sort(
      (a, b) => b.typeWeight * b.totalPages - a.typeWeight * a.totalPages,
    );
    kept = ranked.slice(0, planCap);
    dropped.push(...ranked.slice(planCap).map((r) => r.signature));
  }

  for (const r of kept) allocated.set(r.signature, 1);
  const remaining = planCap - kept.length;

  const extraDemand = kept.map((r) => Math.max(0, Math.min(r.requested, r.totalPages) - 1));
  const totalDemand = extraDemand.reduce((a, b) => a + b, 0);
  if (remaining <= 0 || totalDemand === 0) return { allocated, dropped };

  // Distribute only as much as the sections actually asked for. Without this
  // clamp a generous plan cap inflates every section far past its requested
  // sample - 3 sections wanting 12/15/6 at planCap 200 would get 73/92/33.
  const distributable = Math.min(remaining, totalDemand);
  const exact = extraDemand.map((d) => (d / totalDemand) * distributable);
  const give = exact.map(Math.floor);
  let assigned = give.reduce((a, b) => a + b, 0);

  const order = kept.map((_, i) => i).sort((a, b) => exact[b] - give[b] - (exact[a] - give[a]));

  let progressed = true;
  while (assigned < distributable && progressed) {
    progressed = false;
    for (const i of order) {
      if (assigned >= distributable) break;
      if (give[i] < extraDemand[i]) {
        give[i]++;
        assigned++;
        progressed = true;
      }
    }
  }

  kept.forEach((r, i) => {
    allocated.set(r.signature, Math.min(1 + give[i], r.totalPages));
  });
  return { allocated, dropped };
}
