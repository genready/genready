import { generateFixChecklist, type ChecklistItem } from './fixChecklistService';
import { calculateDetailedContentScore } from '@shared/scoring';
import { estimatePrevalence } from './prevalence';
import type { Confidence, Prevalence, SectionSnapshot } from '@shared/sections';

export interface PageWithReport {
  id: string;
  url: string;
  pageType: string;
  status: string;
  sectionId?: string | null;
  report: {
    id: string;
    deterministicData?: unknown;
    finalScores?: unknown;
    [key: string]: unknown;
  } | null;
}

export interface ExamplePage {
  reportId: string;
  url: string;
  severity: ChecklistItem['severity'];
  problem: string;
}

export interface SectionImpact {
  signature: string;
  label: string;
  pageType: string;
  prevalence: Prevalence;
}

export interface AggregatedIssue {
  metric: string;
  category: ChecklistItem['category'];
  maxSeverity: ChecklistItem['severity'];
  affectedPageCount: number; // now the extrapolated total
  scannedPageCount: number; // pages actually seen carrying the issue
  confidence: Confidence; // weakest tier across contributing sections
  bySection: SectionImpact[];
  examplePages: ExamplePage[]; // renamed from affectedPages
  commonFix: string;
  commonProblem: string;
}

const SEVERITY_RANK: Record<ChecklistItem['severity'], number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

const EXAMPLE_PAGE_CAP = 25;
const CONFIDENCE_RANK: Record<Confidence, number> = { low: 0, medium: 1, high: 2, exact: 3 };

export function computeDomainIssues(
  pages: PageWithReport[],
  sections?: SectionSnapshot[] | null,
): AggregatedIssue[] {
  const sectionBySig = new Map((sections ?? []).map((s) => [s.signature, s]));

  // Pages scanned per section, so prevalence has a denominator.
  const scannedPerSection = new Map<string, number>();
  for (const page of pages) {
    const key = page.sectionId ?? '__none__';
    scannedPerSection.set(key, (scannedPerSection.get(key) ?? 0) + 1);
  }

  // Bucket by (metric, section). Extrapolation must never cross a section.
  const buckets = new Map<
    string,
    {
      metric: string;
      sectionKey: string;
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
        'full',
      );
    } catch {
      continue;
    }

    const sectionKey = page.sectionId ?? '__none__';
    for (const item of checklist) {
      const key = `${item.metric} ${sectionKey}`;
      const existing = buckets.get(key);
      if (existing) {
        existing.entries.push({ page, item });
        continue;
      }
      buckets.set(key, {
        metric: item.metric,
        sectionKey,
        category: item.category,
        entries: [{ page, item }],
      });
    }
  }

  // Roll each metric up across its sections.
  const byMetric = new Map<string, AggregatedIssue>();
  for (const bucket of Array.from(buckets.values())) {
    const section = sectionBySig.get(bucket.sectionKey);
    const sampled = scannedPerSection.get(bucket.sectionKey) ?? bucket.entries.length;
    const flagged = bucket.entries.length;
    const sectionSize = section?.totalPages ?? sampled;
    const prevalence: Prevalence = estimatePrevalence(
      flagged,
      sampled,
      sectionSize,
      section?.partial ?? !section,
    );

    let worst: ChecklistItem['severity'] = 'low';
    let worstEntry = bucket.entries[0];
    for (const entry of bucket.entries) {
      const sev = entry.item.severity as ChecklistItem['severity'];
      if (SEVERITY_RANK[sev] < SEVERITY_RANK[worst]) {
        worst = sev;
        worstEntry = entry;
      }
    }

    const impact: SectionImpact = {
      signature: bucket.sectionKey,
      label: section?.label ?? 'Unsectioned pages',
      // 'informational' matches the default page-type weight (1.0) used
      // elsewhere when a page's type is unknown.
      pageType: section?.pageType ?? 'informational',
      prevalence,
    };
    const examples: ExamplePage[] = bucket.entries.map((e) => ({
      reportId: e.page.report!.id,
      url: e.page.url,
      severity: e.item.severity,
      problem: e.item.problem,
    }));

    const existing = byMetric.get(bucket.metric);
    if (!existing) {
      byMetric.set(bucket.metric, {
        metric: bucket.metric,
        category: bucket.category,
        maxSeverity: worst,
        affectedPageCount: prevalence.estimatedCount,
        scannedPageCount: flagged,
        confidence: prevalence.confidence,
        bySection: [impact],
        examplePages: examples.slice(0, EXAMPLE_PAGE_CAP),
        commonFix: worstEntry.item.fix,
        commonProblem: worstEntry.item.problem,
      });
      continue;
    }

    existing.affectedPageCount += prevalence.estimatedCount;
    existing.scannedPageCount += flagged;
    existing.bySection.push(impact);
    existing.examplePages = existing.examplePages.concat(examples).slice(0, EXAMPLE_PAGE_CAP);
    if (SEVERITY_RANK[worst] < SEVERITY_RANK[existing.maxSeverity]) {
      existing.maxSeverity = worst;
      existing.commonFix = worstEntry.item.fix;
      existing.commonProblem = worstEntry.item.problem;
    }
    // The headline confidence is the weakest contributing section's.
    if (CONFIDENCE_RANK[prevalence.confidence] < CONFIDENCE_RANK[existing.confidence]) {
      existing.confidence = prevalence.confidence;
    }
  }

  return sortIssues(Array.from(byMetric.values()));
}

export function sortIssues(issues: AggregatedIssue[]): AggregatedIssue[] {
  return [...issues].sort((a, b) => {
    const sevDiff = SEVERITY_RANK[a.maxSeverity] - SEVERITY_RANK[b.maxSeverity];
    if (sevDiff !== 0) return sevDiff;
    return b.affectedPageCount - a.affectedPageCount;
  });
}
