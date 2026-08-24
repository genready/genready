// Pure helpers for diffing two site analyses. Compare aggregate scores,
// per-page score movement, and per-metric issue counts.

export interface ScoreBundle {
  overall?: number;
  content?: number;
  crawlability?: number;
}

export interface PageScore {
  url: string;
  reportId?: string;
  overall: number | null;
}

export interface IssueCounts {
  totalIssues: number;
  byMetric: Record<string, number>;
  // Whether affectedPageCount in byMetric was extrapolated (section-scoped
  // run) or measured (legacy/targeted run). Defaults to false (measured)
  // when omitted, matching every run before section-scoped analysis existed.
  extrapolated?: boolean;
}

export interface ScoreDelta {
  previous: number | null;
  current: number | null;
  delta: number | null;
}

export interface PageDeltaEntry {
  url: string;
  reportId?: string;
  previous: number | null;
  current: number | null;
  delta: number;
}

export interface SiteAnalysisDelta {
  aggregate: {
    overall: ScoreDelta;
    content: ScoreDelta;
    crawlability: ScoreDelta;
  };
  pages: {
    improved: PageDeltaEntry[];
    regressed: PageDeltaEntry[];
    unchanged: number;
    added: string[];
    removed: string[];
  };
  issues: {
    // False when the two runs come from different count regimes (one
    // extrapolated, one measured) - differencing an extrapolated total
    // against a measured one (e.g. a targeted fix-verification re-scan
    // against the full section-scoped run before it) can report a metric
    // "resolved" when the extrapolated pages behind it were never
    // re-checked. When false, the arrays below are empty - that emptiness
    // means "not compared," not "zero issues changed."
    comparable: boolean;
    resolved: Array<{ metric: string; delta: number }>;
    newlyRaised: Array<{ metric: string; delta: number }>;
    worsened: Array<{ metric: string; delta: number }>;
    improved: Array<{ metric: string; delta: number }>;
  };
}

function scoreDelta(prev: number | undefined, curr: number | undefined): ScoreDelta {
  const previous = typeof prev === 'number' ? prev : null;
  const current = typeof curr === 'number' ? curr : null;
  if (previous === null || current === null) {
    return { previous, current, delta: null };
  }
  return { previous, current, delta: +(current - previous).toFixed(2) };
}

export function computeSiteAnalysisDelta(
  previousScores: ScoreBundle,
  currentScores: ScoreBundle,
  previousPages: PageScore[],
  currentPages: PageScore[],
  previousIssues: IssueCounts,
  currentIssues: IssueCounts,
  options: { movementThreshold?: number } = {},
): SiteAnalysisDelta {
  const threshold = options.movementThreshold ?? 1;

  const aggregate = {
    overall: scoreDelta(previousScores.overall, currentScores.overall),
    content: scoreDelta(previousScores.content, currentScores.content),
    crawlability: scoreDelta(previousScores.crawlability, currentScores.crawlability),
  };

  const prevByUrl = new Map<string, PageScore>();
  for (const p of previousPages) prevByUrl.set(p.url, p);

  const improved: PageDeltaEntry[] = [];
  const regressed: PageDeltaEntry[] = [];
  const currentUrls = new Set<string>();
  let unchanged = 0;

  for (const curr of currentPages) {
    currentUrls.add(curr.url);
    const prev = prevByUrl.get(curr.url);
    if (!prev) continue; // "added" handled below
    if (prev.overall === null || curr.overall === null) continue;
    const delta = +(curr.overall - prev.overall).toFixed(2);
    if (Math.abs(delta) < threshold) {
      unchanged++;
      continue;
    }
    const entry: PageDeltaEntry = {
      url: curr.url,
      reportId: curr.reportId,
      previous: prev.overall,
      current: curr.overall,
      delta,
    };
    if (delta > 0) improved.push(entry);
    else regressed.push(entry);
  }

  improved.sort((a, b) => b.delta - a.delta);
  regressed.sort((a, b) => a.delta - b.delta);

  const added: string[] = [];
  for (const curr of currentPages) {
    if (!prevByUrl.has(curr.url)) added.push(curr.url);
  }
  const removed: string[] = [];
  for (const prev of previousPages) {
    if (!currentUrls.has(prev.url)) removed.push(prev.url);
  }

  // A metric count is only meaningfully comparable when both runs used the
  // same regime. Differencing an extrapolated count against a measured one
  // (or vice versa) is comparing different kinds of numbers, not a real
  // change - see the `comparable` doc comment on SiteAnalysisDelta.
  const comparable = Boolean(previousIssues.extrapolated) === Boolean(currentIssues.extrapolated);

  const resolved: Array<{ metric: string; delta: number }> = [];
  const newlyRaised: Array<{ metric: string; delta: number }> = [];
  const worsened: Array<{ metric: string; delta: number }> = [];
  const issuesImproved: Array<{ metric: string; delta: number }> = [];

  if (comparable) {
    const allMetrics = new Set<string>([
      ...Object.keys(previousIssues.byMetric),
      ...Object.keys(currentIssues.byMetric),
    ]);

    for (const metric of Array.from(allMetrics)) {
      const prev = previousIssues.byMetric[metric] ?? 0;
      const curr = currentIssues.byMetric[metric] ?? 0;
      const delta = curr - prev;
      if (prev > 0 && curr === 0) {
        resolved.push({ metric, delta });
      } else if (prev === 0 && curr > 0) {
        newlyRaised.push({ metric, delta });
      } else if (delta > 0) {
        worsened.push({ metric, delta });
      } else if (delta < 0) {
        issuesImproved.push({ metric, delta });
      }
    }

    resolved.sort((a, b) => a.metric.localeCompare(b.metric));
    newlyRaised.sort((a, b) => b.delta - a.delta);
    worsened.sort((a, b) => b.delta - a.delta);
    issuesImproved.sort((a, b) => a.delta - b.delta);
  }

  return {
    aggregate,
    pages: {
      improved,
      regressed,
      unchanged,
      added,
      removed,
    },
    issues: {
      comparable,
      resolved,
      newlyRaised,
      worsened,
      improved: issuesImproved,
    },
  };
}
