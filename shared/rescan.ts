import { z } from 'zod';

/**
 * A re-scan re-checks the pages behind one site issue after a fix. The issue
 * card sends which issue it was; the run stores it, with each page's state
 * before the re-scan, in site_analyses.rescan_of. The re-scan page then shows
 * per page whether the issue is gone.
 */
export const rescanIssueSchema = z.object({
  /** The checklist metric the issue groups by, e.g. "Schema Markup". */
  metric: z.string().trim().min(1).max(120),
  /** What the user saw on the card. Display only. */
  title: z.string().trim().min(1).max(200),
});

export type RescanIssue = z.infer<typeof rescanIssueSchema>;

export interface RescanPageState {
  reportId: string | null;
  score: number | null;
  /** Null when no issue was named, or the page had no result. */
  hasIssue: boolean | null;
  problem: string | null;
}

export interface RescanOf {
  baseRunId: string | null;
  baseScore: number | null;
  issue: RescanIssue | null;
  pages: Array<{ url: string; before: RescanPageState | null }>;
}

export type RescanVerdict =
  'waiting' | 'checking' | 'fixed' | 'still_failing' | 'checked' | 'error';

export interface RescanPageView {
  url: string;
  verdict: RescanVerdict;
  before: RescanPageState | null;
  after: RescanPageState | null;
}

export interface RescanView {
  id: string;
  domainId: string;
  status: string;
  createdAt: string;
  issue: RescanIssue | null;
  pages: RescanPageView[];
  /** Pages of the site report that this re-scan did not touch. */
  otherPages: number;
  siteScore: { before: number | null; after: number | null };
}

/**
 * True when a re-scanned page has its report from before the re-scan. The scan
 * of the page gave no result, and the site report kept the last good one.
 */
export function hasNoNewResult(
  url: string,
  reportId: string | null | undefined,
  rescanOf: RescanOf | null,
): boolean {
  return !!reportId && reportId === rescanOf?.pages.find((p) => p.url === url)?.before?.reportId;
}

/** What a re-scanned page's outcome means for the issue it was checked for. */
export function rescanVerdict(
  pageStatus: string,
  hasIssue: boolean | null | undefined,
  issueNamed: boolean,
): RescanVerdict {
  if (pageStatus === 'pending') return 'waiting';
  if (pageStatus === 'running') return 'checking';
  if (pageStatus === 'failed') return 'error';
  if (!issueNamed || hasIssue === null || hasIssue === undefined) return 'checked';
  return hasIssue ? 'still_failing' : 'fixed';
}
