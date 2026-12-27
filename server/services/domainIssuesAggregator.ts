import { generateFixChecklist, type ChecklistItem } from './fixChecklistService';
import { AI_USAGE_METRIC, AI_USAGE_PROBLEMS_METRIC } from '@shared/aiUsagePreferences';
import { calculateDetailedContentScore } from '@shared/scoring';
import { hasScanResult } from '@shared/scanResult';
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
    /** Only 'complete' has a result. See hasScanResult. */
    status?: string | null;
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

/**
 * Page items that describe the site's robots.txt, not the page. The site fix
 * plan already has one site-check action for each, so aggregating them per
 * page would list the same problem twice.
 */
const SITE_CHECK_METRICS: ReadonlySet<string> = new Set([
  AI_USAGE_METRIC,
  AI_USAGE_PROBLEMS_METRIC,
]);
const CONFIDENCE_RANK: Record<Confidence, number> = { low: 0, medium: 1, high: 2, exact: 3 };

/** The fix checklist of one page report, or null when it cannot be built. */
export function pageChecklist(report: PageWithReport['report']): ChecklistItem[] | null {
  if (!report) return null;
  try {
    const contentScore = calculateDetailedContentScore(report as any);
    const crawlabilityReport = (report.deterministicData as any)?.crawlability_analysis ?? null;
    return generateFixChecklist(report as any, contentScore, crawlabilityReport, 'full');
  } catch {
    return null;
  }
}

/**
 * The most severe checklist item a page report carries for one issue metric,
 * or null when the page no longer has the issue. Null checklist (the report
 * could not be read) is `undefined`, so a caller can tell "fixed" from
 * "unknown".
 */
export function pageIssueItem(
  report: PageWithReport['report'],
  metric: string,
): ChecklistItem | null | undefined {
  const checklist = pageChecklist(report);
  if (!checklist) return undefined;
  let worst: ChecklistItem | null = null;
  for (const item of checklist) {
    if (item.metric !== metric) continue;
    if (
      !worst ||
      SEVERITY_RANK[item.severity as ChecklistItem['severity']] <
        SEVERITY_RANK[worst.severity as ChecklistItem['severity']]
    ) {
      worst = item;
    }
  }
  return worst;
}

/**
 * Only pages with a result count. The report of a failed scan is empty, so each
 * check would read its missing data as a problem of the page.
 */
export function computeDomainIssues(
  allPages: PageWithReport[],
  sections?: SectionSnapshot[] | null,
): AggregatedIssue[] {
  const pages = allPages.filter((page) => hasScanResult(page.report));
  const sectionBySig = new Map((sections ?? []).map((s) => [s.signature, s]));

  // Pages scanned per section, so prevalence has a denominator. Only pages
  // with a result count - a `failed` row (routine; set by
  // the scan worker) never got examined for the issue, and letting it
  // inflate the denominator understates prevalence and can wrongly claim
  // `exact` confidence when part of the section was never scanned.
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
    const checklist = pageChecklist(page.report);
    if (!checklist) continue;

    const sectionKey = page.sectionId ?? '__none__';
    for (const item of checklist) {
      if (SITE_CHECK_METRICS.has(item.metric)) continue;
      const key = `${item.metric} ${sectionKey}`;
      const existing = buckets.get(key);
      if (existing) {
        // A page can carry the same metric more than once (two "Quick Win"
        // items, say). The bucket counts pages, so keep one entry per page:
        // its most severe item. Counting items let "pages affected" exceed
        // the pages that exist.
        const samePage = existing.entries.find((e) => e.page === page);
        if (!samePage) {
          existing.entries.push({ page, item });
        } else if (
          SEVERITY_RANK[item.severity as ChecklistItem['severity']] <
          SEVERITY_RANK[samePage.item.severity as ChecklistItem['severity']]
        ) {
          samePage.item = item;
        }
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

  // Examples per (metric, section), kept separate and undistributed until
  // the end - the cap is spread fairly across contributing sections there,
  // rather than filling first-come from whichever section's bucket happens
  // to be processed first.
  const exampleGroupsByMetric = new Map<string, ExamplePage[][]>();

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

    // A bucket with no real section (page.sectionId was null - legacy scans
    // and any run with SECTION_ANALYSIS off) contributes to the aggregate
    // counts but must not render an "Unsectioned pages" evidence line: that
    // internal bucket key is not user-facing copy, and every issue card on
    // the untouched legacy path would otherwise grow a new line.
    const isUnsectioned = bucket.sectionKey === '__none__';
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
    const groups = exampleGroupsByMetric.get(bucket.metric);
    if (groups) {
      groups.push(examples);
    } else {
      exampleGroupsByMetric.set(bucket.metric, [examples]);
    }

    const existing = byMetric.get(bucket.metric);
    if (!existing) {
      byMetric.set(bucket.metric, {
        metric: bucket.metric,
        category: bucket.category,
        maxSeverity: worst,
        affectedPageCount: prevalence.estimatedCount,
        scannedPageCount: flagged,
        confidence: prevalence.confidence,
        bySection: isUnsectioned ? [] : [impact],
        examplePages: [], // filled below once every section's group is known
        commonFix: worstEntry.item.fix,
        commonProblem: worstEntry.item.problem,
      });
      continue;
    }

    existing.affectedPageCount += prevalence.estimatedCount;
    existing.scannedPageCount += flagged;
    if (!isUnsectioned) existing.bySection.push(impact);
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

  for (const issue of Array.from(byMetric.values())) {
    issue.examplePages = distributeExamples(
      exampleGroupsByMetric.get(issue.metric) ?? [],
      EXAMPLE_PAGE_CAP,
    );
  }

  return sortIssues(Array.from(byMetric.values()));
}

/**
 * Spreads the example-page cap round-robin across each contributing
 * section's example group, so a cross-section issue always shows at least
 * one example per section (while a single wide section still fills the
 * cap on its own). Filling first-come from whichever section's bucket
 * happens to be processed first would silently steer the re-scan button
 * (which posts `examplePages`) toward verifying only one section while the
 * card claims a site-wide fix.
 */
function distributeExamples(groups: ExamplePage[][], cap: number): ExamplePage[] {
  const result: ExamplePage[] = [];
  const cursors = new Array(groups.length).fill(0);
  let progressed = true;
  while (result.length < cap && progressed) {
    progressed = false;
    for (let i = 0; i < groups.length && result.length < cap; i++) {
      const cursor = cursors[i];
      if (cursor < groups[i].length) {
        result.push(groups[i][cursor]);
        cursors[i] = cursor + 1;
        progressed = true;
      }
    }
  }
  return result;
}

export function sortIssues(issues: AggregatedIssue[]): AggregatedIssue[] {
  return [...issues].sort((a, b) => {
    const sevDiff = SEVERITY_RANK[a.maxSeverity] - SEVERITY_RANK[b.maxSeverity];
    if (sevDiff !== 0) return sevDiff;
    return b.affectedPageCount - a.affectedPageCount;
  });
}
