import { expect, it } from 'vitest';
import type { AggregatedIssue } from './api-domains';
import { groupIssues } from './issue-groups';

const issue = (metric: string, category: string) => ({ metric, category }) as AggregatedIssue;

it('puts what keeps a bot out before the content, and keeps the order in each group', () => {
  const groups = groupIssues([
    issue('Heading Structure', 'content'),
    issue('Robots.txt', 'crawlability'),
    issue('Claim Strength', 'content'),
  ]);
  expect(groups.map((group) => [group.label, group.issues.map(({ metric }) => metric)])).toEqual([
    ['Crawlability', ['Robots.txt']],
    ['Content', ['Heading Structure', 'Claim Strength']],
  ]);
});

it('has no empty group', () => {
  expect(groupIssues([issue('Robots.txt', 'crawlability')])).toHaveLength(1);
  expect(groupIssues([])).toEqual([]);
});
