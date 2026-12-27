/**
 * What a re-scan can say about the findings of a site when a page gave no result.
 *
 * Such a page keeps its old report for the score and the issues. An old report
 * is no new evidence: its problems must not open a finding that was proven
 * fixed since, and must not close one.
 */
import type { SectionSnapshot } from '@shared/sections';
import { hasNoNewResult, type RescanOf } from '@shared/rescan';
import { computeDomainIssues } from '../domainIssuesAggregator';
import { buildFixPlan } from '../fixPlanService';
import { loadEnrichedPages, type EnrichedPage } from '../siteFixPlanLoader';
import { projectFixPlan } from './project';
import { PAGE_MEASURED_RULES } from './uncheckedRules';

const NOTHING: ReadonlySet<string> = new Set();

/**
 * The rules that this run has no new answer for, or 'all' when no page gave a
 * new result. A problem that a new result shows too is a real answer.
 */
export async function rulesWithoutNewResult(
  run: { id: string; kind: string; rescanOf: unknown; sections: unknown },
  origin: string,
): Promise<ReadonlySet<string> | 'all'> {
  const rescanOf = run.rescanOf as RescanOf | null;
  if (run.kind !== 'rescan' || !rescanOf) return NOTHING;

  const chosen = new Set(rescanOf.pages.map((page) => page.url));
  const pages = (await loadEnrichedPages(run.id)).filter((page) => chosen.has(page.url));
  const old = pages.filter((page) => hasNoNewResult(page.url, page.report?.id, rescanOf));
  const fresh = pages.filter((page) => page.status === 'complete' && !old.includes(page));
  if (fresh.length === 0) return 'all';
  if (old.length === 0) return NOTHING;

  const rulesOf = (some: EnrichedPage[]) => {
    const sections = run.sections as SectionSnapshot[] | null;
    const issues = computeDomainIssues(some, sections);
    const { actions } = buildFixPlan({ issues, checks: null, sections });
    return projectFixPlan(actions, { origin }).map((finding) => finding.ruleId);
  };
  const seenAgain = new Set(rulesOf(fresh));
  return new Set([...PAGE_MEASURED_RULES, ...rulesOf(old).filter((id) => !seenAgain.has(id))]);
}
