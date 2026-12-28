import type { AggregatedIssue } from './api-domains';

export interface IssueGroup {
  key: AggregatedIssue['category'];
  label: string;
  issues: AggregatedIssue[];
}

/**
 * The issues of a site in the order to fix them. Crawlability leads. An access
 * problem gates the score outright (a firewall or a robots.txt block caps a
 * page at 10), so fixing one moves the number further than any amount of
 * content work, and content fixes on a page nothing can reach do not count at all.
 */
export function groupIssues(issues: readonly AggregatedIssue[]): IssueGroup[] {
  return [
    { key: 'crawlability' as const, label: 'Crawlability' },
    { key: 'content' as const, label: 'Content' },
  ]
    .map((group) => ({ ...group, issues: issues.filter(({ category }) => category === group.key) }))
    .filter((group) => group.issues.length > 0);
}
