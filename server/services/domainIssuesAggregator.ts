import { generateFixChecklist, type ChecklistItem } from './fixChecklistService';
import { calculateDetailedContentScore } from '@shared/scoring';

export interface PageWithReport {
  id: string;
  url: string;
  pageType: string;
  status: string;
  report: {
    id: string;
    deterministicData?: unknown;
    finalScores?: unknown;
    [key: string]: unknown;
  } | null;
}

export interface AffectedPage {
  reportId: string;
  url: string;
  severity: ChecklistItem['severity'];
  problem: string;
}

export interface AggregatedIssue {
  metric: string;
  category: ChecklistItem['category'];
  maxSeverity: ChecklistItem['severity'];
  affectedPageCount: number;
  affectedPages: AffectedPage[];
  commonFix: string;
  commonProblem: string;
}

const SEVERITY_RANK: Record<ChecklistItem['severity'], number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

export function computeDomainIssues(pages: PageWithReport[]): AggregatedIssue[] {
  const buckets = new Map<
    string,
    {
      metric: string;
      category: ChecklistItem['category'];
      entries: Array<{ page: PageWithReport; item: ChecklistItem }>;
    }
  >();

  for (const page of pages) {
    if (!page.report) continue;

    let contentScore;
    try {
      contentScore = calculateDetailedContentScore(page.report as any);
    } catch {
      continue;
    }

    const crawlabilityReport =
      (page.report.deterministicData as any)?.crawlability_analysis ?? null;

    let checklist: ChecklistItem[];
    try {
      checklist = generateFixChecklist(
        page.report as any,
        contentScore,
        crawlabilityReport,
        'full'
      );
    } catch {
      continue;
    }

    for (const item of checklist) {
      const existing = buckets.get(item.metric);
      if (existing) {
        existing.entries.push({ page, item });
      } else {
        buckets.set(item.metric, {
          metric: item.metric,
          category: item.category,
          entries: [{ page, item }],
        });
      }
    }
  }

  const issues: AggregatedIssue[] = [];
  Array.from(buckets.values()).forEach((bucket) => {
    let worst: ChecklistItem['severity'] = 'low';
    let worstEntry = bucket.entries[0];
    for (const entry of bucket.entries) {
      const entrySev = entry.item.severity as ChecklistItem['severity'];
      if (SEVERITY_RANK[entrySev] < SEVERITY_RANK[worst]) {
        worst = entrySev;
        worstEntry = entry;
      }
    }

    issues.push({
      metric: bucket.metric,
      category: bucket.category,
      maxSeverity: worst,
      affectedPageCount: bucket.entries.length,
      affectedPages: bucket.entries.map((e: { page: PageWithReport; item: ChecklistItem }) => ({
        reportId: e.page.report!.id,
        url: e.page.url,
        severity: e.item.severity,
        problem: e.item.problem,
      })),
      commonFix: worstEntry.item.fix,
      commonProblem: worstEntry.item.problem,
    });
  });

  return sortIssues(issues);
}

export function sortIssues(issues: AggregatedIssue[]): AggregatedIssue[] {
  return [...issues].sort((a, b) => {
    const sevDiff = SEVERITY_RANK[a.maxSeverity] - SEVERITY_RANK[b.maxSeverity];
    if (sevDiff !== 0) return sevDiff;
    return b.affectedPageCount - a.affectedPageCount;
  });
}
