/**
 * Builds the help drawer's "Your Result" context for the domain report.
 *
 * The domain-side mirror of help-report-data.ts: same shape, but keyed by issue
 * metric and describing a set of pages rather than one page.
 *
 * The value string is formatAffectedCount's output verbatim, tilde and all.
 * That formatter takes no denominator on purpose - issue-impact-format.ts
 * refuses invented totals, and composing an "N of M" string here would
 * reintroduce exactly the overclaiming it exists to prevent.
 */
import type { AggregatedIssue } from '@/lib/api-domains';
import { formatAffectedCount } from '@/lib/issue-impact-format';
import type { HelpReportData } from '@/components/ui/help-panel';

export function buildDomainHelpReportData(issues: AggregatedIssue[]): HelpReportData {
  const data: HelpReportData = {};
  for (const issue of issues) {
    // First wins. Aggregation emits one entry per metric, but a duplicate must
    // not silently replace the larger, earlier finding.
    // Object.hasOwn, not a bare index: metric names are model-generated
    // (shared/fixChecklist.ts) rather than a closed enum, and a metric named
    // "constructor" would otherwise resolve through Object.prototype to a
    // truthy non-entry and be skipped as if already seen.
    if (Object.hasOwn(data, issue.metric)) continue;
    data[issue.metric] = {
      value: formatAffectedCount(issue),
      summary: issue.commonProblem || issue.commonFix,
    };
  }
  return data;
}
